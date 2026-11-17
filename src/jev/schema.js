/**
 * Cấu hình cho plugin `aivora-jev`.
 *
 * KHÔNG import `@deepseek-ai/schemastery`: profile chỉ cài sẵn ba gói host
 * (`cosmokit`, `dsh-util-values`, `schemastery`), và một bundle cài bằng
 * đường dẫn thư mục không tự resolve được gói host nào khác. Validator ở đây
 * viết tay, chỉ dùng JS thuần, để bundle chạy được mà không cần pnpm.
 *
 * Hợp đồng: `validateConfig` KHÔNG BAO GIỜ ném. Nó luôn trả về một cấu hình
 * dùng được, kèm danh sách `warnings` để người dùng biết trường nào bị bỏ.
 * Lý do: một trường cấu hình gõ sai không được phép làm hỏng cả profile.
 */

/** Giá trị mặc định. Mọi trường đều có mặc định để plugin chạy được khi cấu hình rỗng. */
export const DEFAULTS = Object.freeze({
  enabled: true,

  // Nơi gọi System One.
  endpoint: 'https://api.typesafe.ai/v1',
  model: 'jev-latest',

  // Khoá API: đọc từ env trước, cấu hình là phương án dự phòng.
  apiKeyEnv: 'TYPESAFE_API_KEY',
  apiKey: '',

  // Giới hạn tài nguyên.
  maxInFlight: 4,
  cacheSize: 128,
  cacheTtlMs: 600000,
  timeoutMs: 15000,
  errorStreak: 3,
  errorCooldownMs: 30000,

  // Ngân sách token cho phần `state` gửi đi.
  stateBudgetTokens: 24000,
  requestBudgetTokens: 48000,

  // Telemetry.
  telemetryEnabled: true,
  telemetryDir: '',
  telemetryRotateBytes: 20971520,

  // Chế độ: 'off' | 'shadow' | 'enforce'. Ở giai đoạn hiện tại 'shadow' và
  // 'enforce' hành xử giống nhau: chưa có gì thực thi quyết định. Khác biệt
  // chỉ xuất hiện khi cerebellum (L1) được thêm vào.
  mode: 'shadow',

  // DÀNH CHO L1 — hiện CHƯA có code nào đọc `thresholds`. Giữ lại vì
  // `routeDecision` của L1 sẽ dùng đúng ba ngưỡng này; đừng quảng bá nó như
  // một cấu hình đang có tác dụng.
  thresholds: Object.freeze({
    escalate: 0.5,
    externalWriteMin: 0.6,
    ambiguityGate: 0.4,
  }),
})

const MODES = new Set(['off', 'shadow', 'enforce'])

/**
 * Kiểm và làm sạch cấu hình.
 * @param {unknown} raw cấu hình nhận từ row trong `cordis.patch.yml`
 * @returns {{config: object, warnings: string[]}}
 */
export function validateConfig(raw) {
  const warnings = []
  const out = {
    ...DEFAULTS,
    thresholds: { ...DEFAULTS.thresholds },
  }

  if (raw === undefined || raw === null) return { config: out, warnings }
  if (Array.isArray(raw)) {
    // Mảng rỗng là "không cấu hình gì"; mảng có phần tử mới là sai kiểu.
    if (raw.length === 0) return { config: out, warnings }
    warnings.push('config phải là một object; dùng toàn bộ giá trị mặc định')
    return { config: out, warnings }
  }
  if (typeof raw !== 'object') {
    warnings.push('config phải là một object; dùng toàn bộ giá trị mặc định')
    return { config: out, warnings }
  }

  for (const [key, value] of Object.entries(raw)) {
    if (key === 'thresholds') continue
    if (!(key in DEFAULTS)) {
      warnings.push(`bỏ qua trường không xác định: "${key}"`)
      continue
    }
    const expected = DEFAULTS[key]
    if (typeof expected === 'boolean') {
      if (typeof value === 'boolean') {
        out[key] = value
      } else if (key === 'enabled') {
        // `enabled` là công tắc tắt khẩn cấp: một giá trị sai kiểu (ví dụ
        // chuỗi "false", hay `no` của YAML 1.2) phải TẮT plugin chứ không
        // được giữ nguyên trạng thái bật. Fail-closed.
        out[key] = false
        warnings.push('"enabled" phải là boolean; giá trị không hợp lệ nên plugin bị TẮT')
      } else {
        warnings.push(`"${key}" phải là boolean; giữ mặc định ${expected}`)
      }
      continue
    }
    if (typeof expected === 'number') {
      const parsed = Number(value)
      if (Number.isFinite(parsed) && parsed >= 0) out[key] = parsed
      else warnings.push(`"${key}" phải là số không âm; giữ mặc định ${expected}`)
      continue
    }
    // Còn lại là chuỗi.
    if (typeof value === 'string') out[key] = value
    else warnings.push(`"${key}" phải là chuỗi; giữ mặc định`)
  }

  if (!MODES.has(out.mode)) {
    warnings.push(`"mode" phải là một trong ${[...MODES].join('|')}; giữ "${DEFAULTS.mode}"`)
    out.mode = DEFAULTS.mode
  }

  if (raw.thresholds && typeof raw.thresholds === 'object' && !Array.isArray(raw.thresholds)) {
    for (const [key, value] of Object.entries(raw.thresholds)) {
      if (!(key in DEFAULTS.thresholds)) {
        warnings.push(`bỏ qua ngưỡng không xác định: "thresholds.${key}"`)
        continue
      }
      const parsed = Number(value)
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) out.thresholds[key] = parsed
      else warnings.push(`"thresholds.${key}" phải trong [0,1]; giữ mặc định`)
    }
  } else if (raw.thresholds !== undefined) {
    warnings.push('"thresholds" phải là object; dùng mặc định')
  }

  // Chặn giá trị vô nghĩa.
  if (out.maxInFlight < 1) {
    warnings.push('"maxInFlight" phải >= 1; dùng 1')
    out.maxInFlight = 1
  }
  if (out.timeoutMs < 100) {
    warnings.push('"timeoutMs" quá nhỏ; dùng 100')
    out.timeoutMs = 100
  }

  return { config: out, warnings }
}

/** Đọc khoá API: env trước, cấu hình sau. Trả chuỗi rỗng nếu không có. */
export function resolveApiKey(config, env = globalThis.process?.env ?? {}) {
  const fromEnv = config.apiKeyEnv ? env[config.apiKeyEnv] : undefined
  const value = typeof fromEnv === 'string' && fromEnv.trim() ? fromEnv : config.apiKey
  return typeof value === 'string' ? value.trim() : ''
}
