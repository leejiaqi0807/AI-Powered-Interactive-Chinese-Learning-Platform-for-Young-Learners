import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

// Both diagnostics rewrite Java sources. Validate the whole disposable copy before writing anything.
export function prepareWindowCopy({ diagnostic, clock, replacements }) {
  const root = fs.realpathSync(path.resolve(import.meta.dirname, '../../..'))
  const marker = path.join(root, '.disposable')
  if (
    process.env.E2E_LONG_WINDOWS !== '1' ||
    process.env.DB_HOST !== '127.0.0.1' ||
    !fs.lstatSync(marker, { throwIfNoEntry: false })?.isFile() ||
    fs.existsSync(path.join(root, '.git'))
  ) {
    throw Error('Window diagnostics require a disposable project and loopback database')
  }

  const java = path.join(root, 'backend/src/main/java/com/example/aichinese')
  const config = path.join(root, 'frontend/playwright.config.ts')
  function readPrivateFile(file) {
    if (fs.realpathSync(file) !== file || fs.statSync(file).nlink !== 1) {
      throw Error('Refusing to edit a shared source: ' + file)
    }
    return fs.readFileSync(file, 'utf8')
  }
  if (fs.realpathSync(java) !== java) throw Error('Refusing a linked package directory')
  const current = readPrivateFile(config)
  const suites = 'const localSuites = {'
  if (current.split(suites).length !== 2 || current.includes('.diagnostic.ts')) {
    throw Error('Unexpected suite map or already prepared')
  }
  const edits = replacements.map(({ source, pattern, replacement, count }) => {
    const target = path.join(java, source + '.java')
    const code = readPrivateFile(target)
    const matches = code.match(pattern)
    if (!matches || (count !== undefined && matches.length !== count)) throw Error('Unexpected clock in ' + source)
    return [target, code.replace(pattern, replacement)]
  })

  const helper = `package com.example.aichinese;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.${clock.type};
public final class ${clock.name} {
  public static ${clock.type} ${clock.method} {
    if (!"1".equals(System.getenv("E2E_LONG_WINDOWS"))
        || !"ai_chinese_learning_e2e".equals(System.getenv("DEMO_DB_NAME"))
        || !"127.0.0.1".equals(System.getenv("DB_HOST"))
        || !Files.isRegularFile(Path.of("../.disposable")) || Files.exists(Path.of("../.git")))
      throw new IllegalStateException("Unsafe window diagnostic");
    var file = Path.of("target-e2e/time-shift.txt");
    try {
      String value = Files.exists(file) ? Files.readString(file).trim() : "0";
${clock.body}
    } catch (java.io.IOException error) { throw new IllegalStateException(error); }
  }
}`
  fs.writeFileSync(path.join(java, clock.name + '.java'), helper, { flag: 'wx' })
  for (const [file, code] of edits) fs.writeFileSync(file, code)
  const entry = `\n  '**/${diagnostic}.diagnostic.ts': process.env.E2E_LONG_WINDOWS === '1',`
  fs.writeFileSync(config, current.replace(suites, suites + entry))
}
