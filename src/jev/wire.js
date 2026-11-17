/** POST tới System One. Nhận fetchImpl để test bơm được, không phụ thuộc global fetch. */

export class WireError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`)
    this.name = 'WireError'
    this.code = code
  }
}

export async function postDecision({
  endpoint,
  apiKey,
  model,
  state,
  questions,
  timeoutMs = 15000,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== 'function') {
    throw new WireError('TRANSPORT', 'no fetch implementation available')
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener?.('abort', onAbort, { once: true })

  try {
    const response = await fetchImpl(`${trimSlash(endpoint)}/systemone`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, state, questions }),
      signal: controller.signal,
    })

    const text = await response.text()
    if (!response.ok) {
      throw new WireError('HTTP', `${response.status} ${truncate(text, 400)}`)
    }

    try {
      return JSON.parse(text)
    } catch {
      throw new WireError('TRANSPORT', `non-JSON response (${truncate(text, 120)})`)
    }
  } catch (error) {
    if (error instanceof WireError) throw error
    if (error?.name === 'AbortError') {
      throw new WireError('TIMEOUT', `deadline ${timeoutMs} ms`)
    }
    throw new WireError('TRANSPORT', String(error?.message || error))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', onAbort)
  }
}

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '')
}

function truncate(text, max) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max)}...`
}
