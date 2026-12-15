/** A missing fixture, token or rendered row should fail at the lookup and identify the bad index. */
export function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new RangeError(`Expected item at index ${index} in a list of length ${items.length}.`)
  return item
}
