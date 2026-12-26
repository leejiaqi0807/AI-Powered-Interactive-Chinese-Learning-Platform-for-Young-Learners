import { expect, it } from 'vitest'

const components = import.meta.glob<string>('../**/*.vue', { eager: true, query: '?raw', import: 'default' })
const stylesheets = import.meta.glob<string>('./*.css', { eager: true, query: '?raw', import: 'default' })

/** Without a rule on purpose: tests find these elements by their class. */
const TEST_HOOKS = ['ai-hint', 'learn-panda', 'pagination-info']

it('has a style rule for every class that a template writes', () => {
  const ownStyles = Object.values(components).flatMap((code) => code.match(/<style[^]*?<\/style>/g) ?? [])
  const css = [...Object.values(stylesheets), ...ownStyles].join('\n').replace(/\/\*[^]*?\*\//g, '')
  const styled = new Set([...(css.match(/(?<=\.)[a-z][\w-]*/gi) ?? []), ...TEST_HOOKS])

  const unstyled = Object.entries(components).flatMap(([path, code]) =>
    Array.from(code.matchAll(/(?<![\w:-])class="([^"]+)"/g), ([, names]) => names!.trim().split(/\s+/))
      .flat()
      .filter((name) => !styled.has(name))
      .map((name) => `${path}: ${name}`),
  )
  expect(unstyled).toEqual([])
})
