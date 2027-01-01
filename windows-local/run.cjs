// Runs the local MandarinSpark checkout from Start-MandarinSpark.cmd in one console.
const { spawn, execFileSync, execFile } = require('node:child_process')
const fs = require('node:fs')
const services = require('./service-config.cjs')
const path = require('node:path')
const net = require('node:net')
const { setTimeout: sleep } = require('node:timers/promises')

const repo = process.cwd()
const base = __dirname
const mysql = path.join(base, 'mysql')
const mysqlIni = path.join(mysql, 'my.ini')
const clientIni = path.join(base, 'credentials', 'mysql-admin.ini')
const url = 'http://127.0.0.1:5175/'
const api = 'http://127.0.0.1:8081/'
let stopping = false
const started = new Map()

function listening(port) {
  return new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1')
    const end = ok => { socket.destroy(); resolve(ok) }
    socket.once('connect', () => end(true))
    socket.once('error', () => end(false))
    socket.setTimeout(1000, () => end(false))
  })
}
async function ready(host) {
  try {
    const options = { signal: AbortSignal.timeout(3000) }
    const health = await (await fetch(host + 'api/v1/health', options)).json()
    if (health?.data?.status !== 'UP') return false
    const courses = await (await fetch(host + 'api/v1/public/classes?page=0&size=1', options)).json()
    return courses?.success === true && Number.isInteger(courses.data?.totalItems)
  } catch { return false }
}
function start(name, executable, args, cwd, env=process.env) {
  if (stopping) return
  console.log('正在启动 ' + name + ' …')
  const child = spawn(executable, args, {cwd, env, stdio: ['pipe','inherit','inherit']})
  started.set(name, child)
  child.once('error', e => stop(1, name + ' 启动失败 ' + e.message))
  child.once('exit', () => {
    if (started.get(name)!==child) return
    started.delete(name)
    if (!stopping) stop(1, name + ' 已退出，请检查上面的日志。')
  })
}
async function waitFor(name, check) {
  const until = Date.now() + 120000
  while (!stopping && Date.now() < until) {
    if (await check()) return
    await sleep(600)
  }
  throw Error('等待 ' + name + ' 启动超时。')
}
function stop(code, message) {
  if (stopping) return
  stopping = true
  if (message) console.error(message)
  for (const name of ['Frontend', 'Spring Boot']) started.get(name)?.kill()
  if (started.has('MySQL')) {
    try {
      execFileSync('mysqladmin.exe', ['--defaults-file=' + clientIni, 'shutdown'], {timeout: 30000})
    } catch {
      console.error('请检查本地数据库的运行状态。')
      code = 1
    }
  }
  process.exit(code)
}

const frontend = path.join(repo,'frontend')
const backend = path.join(repo,'backend')
const classpath = path.join(backend,'target','runtime.classpath')
const appJar = path.join(backend,'target','mandarinspark.jar')

function newerThan(input, time) {
  // Desktop sync utilities touch directories and create temporary sidecar files.
  if (input.endsWith('.baiduyun.uploading.cfg')) return false
  const stat = fs.lstatSync(input,{throwIfNoEntry:false})
  if (stat?.isDirectory()) return fs.readdirSync(input).some(item => newerThan(path.join(input,item),time))
  return stat?.isFile() && stat.mtimeMs > time
}
function needsBuild(dir, output, inputs) {
  if (!fs.existsSync(output)) return true
  const time = fs.statSync(output).mtimeMs
  return inputs.some(input => newerThan(path.join(dir,input),time))
}
function build(dir, command) {
  execFileSync('cmd.exe', ['/d','/c',command], {cwd:dir,stdio:'inherit'})
}
function runtimeJars() {
  return fs.readFileSync(classpath,'utf8').trim().split(path.delimiter)
}
function prepare() {
  const inputs = ['src','public', ...fs.readdirSync(frontend).filter(name =>
    /^(index\.html|package(-lock)?\.json|vite\.config\.ts|tsconfig.*\.json|\.env(?:\..+)?)$/.test(name))]
  if (needsBuild(frontend,path.join(frontend,'dist','index.html'),inputs)) {
    console.log('正在构建前端 …')
    build(frontend,'npm.cmd ci --prefer-offline --no-audit --no-fund')
    build(frontend,'npm.cmd run build')
  }
  if (needsBuild(backend,appJar,['src/main','pom.xml']) || !fs.existsSync(classpath)
      || fs.statSync(appJar).mtimeMs > fs.statSync(classpath).mtimeMs
      || runtimeJars().some(file => !file || !fs.existsSync(file))) {
    console.log('正在构建后端 …')
    build(backend,'mvnw.cmd -B -ntp -Dmaven.test.skip=true -Dspring-boot.repackage.skip=true clean package '
      + 'org.apache.maven.plugins:maven-dependency-plugin:3.11.0:build-classpath '
      + '-DincludeScope=runtime -Dmdep.outputFile=target/runtime.classpath')
  }
}

function launchBackend(env) {
  const cp = [appJar,...runtimeJars()].join(path.delimiter)
  start('Spring Boot','java.exe',['-cp',cp,'com.example.aichinese.AichineseApplication',
    '--spring.profiles.active=local'],backend,env)
}
function watchServiceConfig() {
  // Serialize reloads. Only replace the Java process that this launcher owns.
  let queue = Promise.resolve()
  fs.watchFile(services.settingsFile, {interval: 900}, (now,previous) => {
    if (stopping || now.mtimeMs === previous.mtimeMs) return
    queue = queue.then(async () => {
      const old = started.get('Spring Boot')
      if (!old || stopping) return
      const env = services.backendEnvironment()
      console.log('服务配置已更改，正在重新加载后端 …')
      await new Promise((resolve,reject) => {
        started.delete('Spring Boot')
        old.once('exit',resolve)
        if (!old.kill()) {
          started.set('Spring Boot', old)
          reject(Error('后端未能重启，请手动重启本机服务。'))
        }
      })
      if (stopping) return
      launchBackend(env)
      await waitFor('Spring Boot', () => ready(api))
      console.log('后端已读取本机配置。请在管理页面确认各服务。')
    }).catch(e => console.error(e.message))
  })
}

function openSite() {
  if (process.stdin.isTTY && !process.env.MANDARINSPARK_NO_BROWSER) execFile('explorer.exe', [url], () => {})
}
async function main() {
  if (!fs.existsSync(mysqlIni) || !fs.existsSync(path.join(repo,'backend','config','application-local.yml'))) {
    throw Error('未找到本机的 MandarinSpark 配置。')
  }
  const [dbUp, apiUp, webUp] = await Promise.all([3307,8081,5175].map(listening))
  if (webUp && apiUp && await ready(url) && await ready(api)) {
    console.log('MandarinSpark 已经在运行 ' + url)
    openSite()
    return
  }
  if (webUp || apiUp) throw Error('端口 5175 或 8081 正在使用，请勿重复启动。')
  if (dbUp && !fs.existsSync(path.join(mysql,'mysqld.pid'))) throw Error('端口 3307 已被其他程序占用。')
  prepare()
  const marker = path.join(base, 'stop-request.txt')
  fs.watchFile(marker, {interval: 500}, (now, previous) => {
    if (now.mtimeMs > previous.mtimeMs && now.size > 0) stop(0)
  })
  if (!dbUp) start('MySQL', 'mysqld.exe', ['--defaults-file=' + mysqlIni, '--console'], mysql)
  await waitFor('MySQL', () => listening(3307))
  const dbPath = execFileSync('mysql.exe', ['--defaults-file='+clientIni,'-N','-B','-r','-e','SELECT @@datadir'],
    {encoding:'utf8',timeout:6000}).trim()
  if (path.resolve(dbPath).toLowerCase() !== path.join(mysql,'data').toLowerCase()) throw Error('数据库目录不匹配。')
  launchBackend(services.backendEnvironment())
  watchServiceConfig()
  await waitFor('Spring Boot', () => ready(api))
  start('Frontend',process.execPath,['serve.mjs'],frontend)
  await waitFor('Frontend', () => ready(url))
  console.log('\nMandarinSpark 启动成功  ' + url + '\n请保持此窗口开启。按回车停止本次启动的服务。\n')
  openSite()
  if (process.stdin.isTTY) process.stdin.once('data', () => stop(0))
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
main().catch(e => stop(1,e.message))

