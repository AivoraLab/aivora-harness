/**
 * Doi chung DUONG cho P0 spike.
 *
 * Cau hoi ma spike phai tra loi duoc khong chi la "cost-meter co im lang khong",
 * ma con la "no im lang VI LY DO GI". Mot lan chay khong co ban ghi chi co the
 * co nghia la cost-meter hong, hoac no khong duoc mount, hoac ledger ghi sai cho.
 *
 * Plugin nay co y lam dieu nguoc lai: no cung chan `llm/stream`, cung khong goi
 * `next()`, nhung **co** phat mot chunk `usage`. Neu ledger sinh ra mot ban ghi
 * co `calls: 1`, thi duong ghi cua cost-meter hoat dong binh thuong — va su im
 * lang cua spike chinh la do spike khong phat `usage`, dung nhu thiet ke.
 *
 * Khong import `@deepseek-ai/*`.
 */

export const name = 'aivora-spike-positive-control'

export const DEFAULTS = {
  inputTokens: 100,
  outputTokens: 20,
  text: '[aivora-spike] positive control',
}

async function* controlStream(config) {
  const text = typeof config.text === 'string' ? config.text : DEFAULTS.text
  const inputTokens = Number.isSafeInteger(config.inputTokens) ? config.inputTokens : DEFAULTS.inputTokens
  const outputTokens = Number.isSafeInteger(config.outputTokens) ? config.outputTokens : DEFAULTS.outputTokens
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'usage', usage: { inputTokens, outputTokens } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export function apply(ctx, config) {
  const settings = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  ctx.on('llm/stream', () => controlStream(settings), { global: true, prepend: true })
}
