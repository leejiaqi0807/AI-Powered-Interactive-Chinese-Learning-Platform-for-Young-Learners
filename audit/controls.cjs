const fs = require('node:fs')
const path = require('node:path')
const { parse } = require('../frontend/node_modules/@vue/compiler-dom')
const root = path.join(__dirname, '../frontend/src')
const mark = process.argv.includes('--label-copy')
if (
  mark &&
  (!fs.existsSync(path.join(__dirname, '../.disposable')) || fs.existsSync(path.join(__dirname, '../.git')))
) {
  throw new Error('Only label a disposable copy of the source tree')
}
const list = []
const names = new Set()
for (const file of fs
  .readdirSync(root, { recursive: true })
  .filter((f) => f.endsWith('.vue'))
  .sort()) {
  const name = path.basename(file, '.vue')
  if (names.has(name)) throw new Error('Duplicate component ' + name)
  names.add(name)
  const full = path.join(root, file)
  let text = fs.readFileSync(full, 'utf8')
  const tree = parse(text, { parseMode: 'sfc' })
  const marks = []
  function visit(node) {
    if (node.type !== 1) return
    const { tag, props, loc } = node
    const signature = props
      .map((p) => p.loc.source)
      .filter((p) => /^(?:@|v-on|v-model|:?(?:id|to|href|type|role|data-testid|disabled|readonly|is)\b|v-if)/.test(p))
      .join(' ')
      .replace(/\s+/g, ' ')
    if (tag === 'component' && /RouterLink|'button'/.test(signature)) {
      list.push({
        id: name + ':dynamic',
        file: file.replaceAll('\\', '/'),
        line: loc.start.line,
        tag,
        signature,
      })
    } else if (
      /^(button|input|textarea|select|a|form|summary|RouterLink|canvas|audio|video)$/.test(tag) ||
      (node.tagType === 0 && /@(?:click|pointerdown|drop|keydown|submit)|role="(?:button|tab|switch)"/.test(signature))
    ) {
      const id = name + ':' + (marks.length + 1)
      marks.push([loc.start.offset + 1 + tag.length, id])
      list.push({
        id,
        file: file.replaceAll('\\', '/'),
        line: loc.start.line,
        tag,
        signature,
      })
    }
    node.children.forEach(visit)
  }
  tree.children.filter((c) => c.tag === 'template').forEach(visit)
  if (mark) {
    for (const [offset, id] of marks.reverse())
      text = text.slice(0, offset) + ' data-audit-id="' + id + '"' + text.slice(offset)
    fs.writeFileSync(full, text)
  }
}
process.stdout.write(JSON.stringify(list, null, 2))
