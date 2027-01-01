// Local-only service configuration for MandarinSpark. No key is passed on the command line.
'use strict'
const { spawnSync, execFileSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const home = process.env.USERPROFILE
const pwsh = [
  path.join(process.env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe'),
  path.join(home,'.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe')
].find(f => fs.existsSync(f)) || 'pwsh.exe'
const script = path.join(__dirname,'Services.ps1')
const settingsFile = path.join(__dirname,'credentials','services.dpapi')
const allowed = new Set([
  'AI_PROVIDER','AI_API_KEY','AI_API_BASE_URL','AI_MODEL_NAME','AI_FFMPEG_PATH',
  'TENCENT_SOE_APP_ID','TENCENT_SOE_SECRET_ID','TENCENT_SOE_SECRET_KEY','TAVUS_DEPLOYMENT_ID',
  'SMTP_ENABLED','SMTP_HOST','SMTP_PORT','SMTP_PROTOCOL','SMTP_USERNAME','SMTP_PASSWORD',
  'SMTP_FROM','FRONTEND_BASE_URL'
])
function backendEnvironment() {
  const env = {...process.env, FRONTEND_BASE_URL:'http://127.0.0.1:5175'}
  if (!fs.existsSync(settingsFile)) return env
  try {
    const values=JSON.parse(execFileSync(pwsh,
      ['-NoProfile','-NonInteractive','-File',script,'-Mode','Launch'],
      {encoding:'utf8',input:'mandarinspark-local-backend\n',stdio:['pipe','pipe','ignore'],timeout:15000}))
    for (const [key,value] of Object.entries(values)) {
      if (!allowed.has(key) || typeof value!=='string' || /[\0\r\n]/.test(value)) throw Error('invalid option')
      env[key]=value
    }
    return env
  } catch {
    throw Error('未能读取本机加密配置，请在原 Windows 账户下打开 Configure-MandarinSpark.cmd。')
  }
}
module.exports={backendEnvironment, settingsFile}
if (require.main===module) {
  const mode=process.argv[2]||'Setup'
  if (!['Setup','Check','Status'].includes(mode)) process.exit(2)
  const result=spawnSync(pwsh,['-NoProfile','-STA','-File',script,'-Mode',mode],{stdio:'inherit'})
  if (result.error) console.error('请检查本机 PowerShell 7 是否可用。')
  process.exit(result.status ?? 1)
}
