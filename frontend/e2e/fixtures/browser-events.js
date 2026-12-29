/* global document, KeyboardEvent, Element, console */
for (const type of ['click', 'input', 'change', 'submit', 'drop', 'pointerdown', 'keydown', 'play', 'playing']) {
  document.addEventListener(
    type,
    (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (event instanceof KeyboardEvent && !/^(?:Enter| |Escape|Arrow(?:Up|Down|Left|Right)|[1-9])$/.test(event.key)) {
        return
      }
      const marker = target.closest('[data-audit-id]')?.getAttribute('data-audit-id')
      if (marker) console.debug('UI ' + marker + ' ' + type)
      // Ancestors can delegate key handling. Record traversal separately from an actual handler assertion.
      if (type !== 'keydown') return
      for (const element of event.composedPath()) {
        if (!(element instanceof Element)) continue
        const parent = element.getAttribute('data-audit-id')
        if (parent && parent !== marker) console.debug('UI ' + parent + ' keypath')
      }
    },
    true,
  )
}
