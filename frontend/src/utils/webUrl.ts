/** Parse an absolute HTTP(S) link without credentials. Callers decide which hosts and paths they accept. */
export function parseWebUrl(value: string): URL | null {
  // Check the original authority before URL normalizes extra slashes, backslashes or empty credentials.
  if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value)) return null
  if (/[\\\s\p{Cc}]/u.test(value)) return null
  try {
    const url = new URL(value)
    return url.hostname && url.port !== '0' ? url : null
  } catch {
    return null
  }
}
