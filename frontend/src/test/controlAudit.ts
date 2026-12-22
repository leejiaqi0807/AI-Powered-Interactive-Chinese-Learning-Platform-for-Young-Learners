import { config } from '@vue/test-utils'

// In Vitest a component may live outside document. Capture at its root, and also on document
// for overlays teleported to body. These events are simulated and never counted as browser actions.
const events = ['click', 'submit', 'input', 'change', 'dragstart', 'drop', 'pointerdown']
const recorded = new Set<string>()
const observed = new WeakSet<EventTarget>()

function collect(event: Event) {
  if (!(event.target instanceof Element)) return
  const control = event.target.closest('[data-audit-at]')
  if (!control || (event.type !== 'submit' && control.tagName === 'FORM')) return
  if (event.type === 'pointerdown' && control.tagName !== 'CANVAS') return
  const key = control.getAttribute('data-audit-at') + ' ' + event.type
  if (recorded.has(key)) return
  recorded.add(key)
  // eslint-disable-next-line no-console -- Opt-in component interaction evidence.
  console.info('UNIT_CONTROL ' + key)
}

function observe(target: EventTarget) {
  if (observed.has(target)) return
  observed.add(target)
  for (const type of events) target.addEventListener(type, collect, true)
}

observe(document)
config.global.mixins = [
  ...(config.global.mixins ?? []),
  {
    mounted() {
      const root: Node = this.$el
      if (root?.parentNode) observe(root.parentNode)
    },
  },
]
