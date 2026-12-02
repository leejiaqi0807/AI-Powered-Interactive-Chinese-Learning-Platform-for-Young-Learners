interface MapPoint {
  readonly x: number
  readonly y: number
}

// Four bends repeat down the page. The longer third bend leaves room for an open lesson card.
const BENDS = [
  { x: 0, y: 56 },
  { x: -94, y: 147 },
  { x: -11, y: 266 },
  { x: 63, y: 408 },
]
const CYCLE_HEIGHT = 456

export function levelPoint(index: number): MapPoint {
  const cycle = Math.floor(index / BENDS.length)
  const bend = BENDS[index - cycle * BENDS.length]!
  return { x: bend.x, y: cycle * CYCLE_HEIGHT + bend.y }
}

export function mapHeight(levels: number): number {
  return levels ? levelPoint(levels - 1).y + 108 : 0
}

const round = (value: number) => Math.round(value * 10) / 10

/** The road from place `index` to the next one: a Catmull-Rom curve, so it bends smoothly through every disc. */
function roadSegment(index: number): string {
  const before = levelPoint(index - 1)
  const from = levelPoint(index)
  const to = levelPoint(index + 1)
  const after = levelPoint(index + 2)
  const first = { x: from.x + (to.x - before.x) / 6, y: from.y + (to.y - before.y) / 6 }
  const second = { x: to.x - (after.x - from.x) / 6, y: to.y - (after.y - from.y) / 6 }
  return `C${round(first.x)} ${round(first.y)} ${round(second.x)} ${round(second.y)} ${to.x} ${to.y}`
}

export function roadPath(last: number): string {
  const start = levelPoint(0)
  let path = `M${start.x} ${start.y}`
  for (let index = 0; index < last; index += 1) path += roadSegment(index)
  return path
}
