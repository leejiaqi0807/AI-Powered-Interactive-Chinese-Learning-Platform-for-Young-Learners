/* global window, location, document, KeyboardEvent, Element, console */
// Passive observation of interactions on the local app. Do not capture names, text, form values or raw keys.
if (window === window.top && location.hostname === '127.0.0.1') {
  const selector = 'a,button,input,textarea,select,form,summary,canvas,video,audio,[role],[data-testid]'
  const safe = /^[A-Za-z][\w:-]{0,60}$/
  for (const type of ['click', 'change', 'submit', 'drop', 'keydown', 'play', 'invalid']) {
    document.addEventListener(
      type,
      (event) => {
        if (event instanceof KeyboardEvent && !/^(Enter|Escape|Arrow(Up|Down|Left|Right)| )$/.test(event.key)) return
        if (!(event.target instanceof Element)) return
        const target = event.target.closest(selector)
        if (!target) return
        const owner = target.closest('[data-testid]')
        const id = owner?.getAttribute('data-testid') ?? ''
        const marker = safe.test(id) ? '#' + id : ''
        const tag = target.tagName.toLowerCase()
        if (/^[a-z][a-z0-9-]*$/.test(tag)) console.debug('ACTION ' + type + ' ' + tag + marker)
      },
      { capture: true, passive: true },
    )
  }
}
