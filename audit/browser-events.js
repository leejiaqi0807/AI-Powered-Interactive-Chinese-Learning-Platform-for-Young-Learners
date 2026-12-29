for (const type of ['click', 'input', 'change', 'submit', 'drop', 'pointerdown', 'keydown']) {
  document.addEventListener(
    type,
    (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (event instanceof KeyboardEvent && !['Enter', ' ', 'Escape', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        return
      }
      const marker = target.closest('[data-audit-id]')?.getAttribute('data-audit-id')
      if (marker) console.debug('UI ' + marker + ' ' + type)
    },
    true,
  )
}
