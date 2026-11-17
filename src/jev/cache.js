/** LRU nhỏ, có TTL. Dùng cho cache quyết định của Jev. */

export function createCache({ max = 128, ttlMs = 600_000, now = () => Date.now() } = {}) {
  const map = new Map()

  function get(key) {
    const hit = map.get(key)
    if (!hit) return undefined
    if (hit.expires <= now()) {
      map.delete(key)
      return undefined
    }
    // chạm lại -> đưa lên cuối
    map.delete(key)
    map.set(key, hit)
    return hit.value
  }

  function set(key, value, ttl = ttlMs) {
    if (ttl <= 0) return value
    map.set(key, { value, expires: now() + ttl })
    while (map.size > max) {
      const oldest = map.keys().next()
      if (oldest.done) break
      map.delete(oldest.value)
    }
    return value
  }

  function clear() {
    map.clear()
  }

  function stats() {
    return { size: map.size, max, ttlMs }
  }

  return { get, set, clear, stats, get size() { return map.size } }
}
