import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { getPromptDef, loadPromptBody } from './aiPrompts'
import { familyCol } from './family'

// ---- Gemini AI của gia đình: gọi THẲNG TỪ ĐIỆN THOẠI (không có máy chủ) ----
// Cấu hình: families/{familyId}/botConfig/gemini { apiKey, enabled, updatedAt, updatedByName }
//   Rules: dùng chung collection `botConfig/{id}` (thành viên đọc được để máy mình gọi API, CHỈ CHỦ GIA ĐÌNH sửa).
//   Khác với Zalo Bot, Gemini REST API hỗ trợ CORS nên app đọc được kết quả JSON và kiểm tra kết nối trực tiếp.
//   Không dùng AbortSignal.timeout hay regex lookbehind để giữ tương thích iOS 15.1.
//   Tự động gọi GET /v1beta/models (0 token) để kiểm tra kết nối và lấy danh sách model thực tế khả dụng cho API Key,
//   tránh lỗi 404 khi Google đổi / ngừng hỗ trợ tên model cũ.

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta'
const LIST_TIMEOUT_MS = 10000
const ATTEMPT_TIMEOUT_MS = 7000
const VISION_TIMEOUT_MS = 20000
const MAX_MODEL_ATTEMPTS = 8
const MAX_UNIT_LEN = 16
const MAX_ING_LEN = 40
const MAX_DISH_LEN = 80

// Bộ nhớ tạm danh sách model khả dụng theo từng API Key (tránh gọi /models lặp lại trong cùng phiên mở app)
const modelCache = new Map<string, string[]>()

export interface GeminiConfig {
  apiKey: string
  enabled: boolean
}

export interface UnitQuery {
  text: string
  qty?: string
}

export interface DishIngredientQuery {
  name: string
  existing: string[] // nguyên liệu đã có sẵn trên món này (AI chỉ tìm phần chưa có)
}

export interface GeminiTestResult {
  total: number
  recommended: string
  models: string[]
}

export const geminiConfigDoc = () => doc(familyCol('botConfig'), 'gemini')

export async function loadGeminiConfig(): Promise<GeminiConfig | null> {
  const snap = await getDoc(geminiConfigDoc())
  if (!snap.exists()) return null
  const d = snap.data()
  return { apiKey: String(d.apiKey ?? ''), enabled: d.enabled !== false }
}

// Chủ gia đình lưu cài đặt; apiKey để trống = giữ nguyên key đã lưu
export async function saveGeminiConfig(v: { apiKey?: string; enabled: boolean }, byName: string) {
  await setDoc(
    geminiConfigDoc(),
    {
      enabled: v.enabled,
      ...(v.apiKey ? { apiKey: v.apiKey } : {}),
      updatedAt: serverTimestamp(),
      updatedByName: byName,
    },
    { merge: true },
  )
}

const normKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

function cleanUnit(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const s = raw
    .trim()
    .replace(/^[()[\]"'`.,;:\s]+|[()[\]"'`.,;:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
  return s.length <= MAX_UNIT_LEN ? s : s.slice(0, MAX_UNIT_LEN).trim()
}

// Đọc thông điệp lỗi chi tiết từ phản hồi JSON của Google
async function readErrorDetail(res: Response): Promise<string> {
  try {
    const errJson = (await res.json()) as { error?: { message?: string } }
    return errJson.error?.message?.trim() ?? ''
  } catch {
    return ''
  }
}

function formatHttpError(status: number, detail: string, apiKey: string): Error {
  if (status === 400 || status === 401 || status === 403) {
    const hint = apiKey.startsWith('AQ.')
      ? ' (Lưu ý: nếu key tạo ở Vertex AI / Google Cloud thì hãy tạo key ở aistudio.google.com/apikey).'
      : ''
    return new Error((detail ? `API Key không hợp lệ (${detail}).` : 'API Key không hợp lệ hoặc không có quyền truy cập.') + hint)
  }
  if (status === 429) {
    return new Error('Đã vượt giới hạn gọi miễn phí của Gemini. Vui lòng thử lại sau.')
  }
  return new Error(detail ? `${detail} (HTTP ${status})` : `Lỗi Gemini (HTTP ${status}).`)
}

// Bỏ qua các model chuyên biệt không dùng cho sinh văn bản JSON (nhúng, ảnh, giọng nói, video, live...)
function isNonTextModel(id: string): boolean {
  const s = id.toLowerCase()
  return (
    s.includes('embed') ||
    s.includes('imagen') ||
    s.includes('veo') ||
    s.includes('tts') ||
    s.includes('audio') ||
    s.includes('image') ||
    s.includes('live') ||
    s.includes('aqa') ||
    s.includes('robotics') ||
    s.includes('computer-use') ||
    s.includes('vision')
  )
}

// Trích số phiên bản từ tên model (vd "gemini-2.5-flash" -> 2.5, "gemini-3-flash" -> 3)
function modelVersion(id: string): number {
  const m = /gemini-(\d+(?:\.\d+)?)/.exec(id.toLowerCase())
  return m ? Number(m[1]) : 0
}

// Xếp hạng ưu tiên model: ưu tiên các bản Flash nhanh / miễn phí (flash-lite -> flash -> bản ổn định trước preview/exp -> phiên bản mới trước)
function rankModels(ids: string[]): string[] {
  const textOnly = ids.filter((id) => !isNonTextModel(id))
  const pool = textOnly.length > 0 ? textOnly : ids

  const score = (id: string): number => {
    const s = id.toLowerCase()
    let p = 0
    if (s.startsWith('gemini-')) p += 1000
    if (s.includes('flash-lite')) p += 500
    else if (s.includes('flash')) p += 400
    else if (s.includes('pro')) p += 200
    if (s.includes('latest')) p += 40
    // Ưu tiên bản ổn định hơn preview / exp / thinking
    if (!s.includes('preview') && !s.includes('exp') && !s.includes('thinking')) p += 80
    // Phiên bản cao hơn được ưu tiên nhẹ
    p += Math.min(modelVersion(s) * 10, 100)
    return p
  }

  return [...pool].sort((a, b) => score(b) - score(a) || a.localeCompare(b))
}

/**
 * Lấy danh sách các model hỗ trợ `generateContent` đang khả dụng với API Key (GET /v1beta/models — tốn 0 token).
 * Có lưu tạm trong bộ nhớ cho phiên mở app (`forceRefresh = true` khi bấm Kiểm tra kết nối).
 */
export async function listAvailableModels(apiKey: string, forceRefresh = false): Promise<string[]> {
  if (!forceRefresh) {
    const cached = modelCache.get(apiKey)
    if (cached && cached.length > 0) return cached
  }
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), LIST_TIMEOUT_MS)
  try {
    const res = await fetch(`${API_BASE}/models?pageSize=100`, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: ctrl.signal,
    })
    if (!res.ok) {
      const detail = await readErrorDetail(res)
      throw formatHttpError(res.status, detail, apiKey)
    }
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>
    }
    const ids = (data.models ?? [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name ?? '').replace(/^models\//, '').trim())
      .filter(Boolean)
    const ranked = rankModels(ids)
    if (ranked.length === 0) {
      throw new Error('Kết nối được nhưng API Key chưa có model generateContent nào khả dụng.')
    }
    modelCache.set(apiKey, ranked)
    return ranked
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Kết nối Gemini quá thời gian chờ.')
    }
    throw err instanceof Error ? err : new Error('Không lấy được danh sách model từ Gemini.')
  } finally {
    window.clearTimeout(timer)
  }
}

// Chuyển model vừa gọi thành công lên đầu danh sách cache (và đẩy các model vừa lỗi/quá tải xuống cuối) để lần sau gọi ăn ngay
function promoteModel(apiKey: string, list: string[], winner: string, failed: Set<string>) {
  const rest = list.filter((m) => m !== winner && !failed.has(m))
  const tail = list.filter((m) => failed.has(m) && m !== winner)
  modelCache.set(apiKey, [winner, ...rest, ...tail])
}

// Chuẩn bị body theo từng model: các dòng Gemma không hỗ trợ `responseMimeType`, bỏ ra để không bị 400 (parser vẫn tách JSON tốt)
function bodyForModel(model: string, body: Record<string, unknown>): Record<string, unknown> {
  if (!model.toLowerCase().includes('gemma')) return body
  const gen = body.generationConfig as Record<string, unknown> | undefined
  if (!gen || !('responseMimeType' in gen)) return body
  const { responseMimeType: _, ...restGen } = gen
  return { ...body, generationConfig: restGen }
}

// Gọi Gemini REST API: KHÔNG gọi cố định 1 model; tự lấy danh sách khả dụng từ /v1beta/models và tự động thử lần lượt
// sang các model khác nếu gặp lỗi quá tải (503), hết quota (429), không khả dụng (404), lỗi server (5xx), lỗi model (400) hoặc timeout.
// `requireVision`: bỏ qua các model chỉ hỗ trợ văn bản (vd gemma) khi gửi kèm hình ảnh.
async function callGemini(
  apiKey: string,
  body: Record<string, unknown>,
  attemptTimeoutMs = ATTEMPT_TIMEOUT_MS,
  requireVision = false,
): Promise<{ text: string; model: string }> {
  const models = await listAvailableModels(apiKey)
  const pool = requireVision ? models.filter((m) => m.toLowerCase().startsWith('gemini-')) : models
  const candidates = (pool.length > 0 ? pool : models).slice(0, MAX_MODEL_ATTEMPTS)
  const failed = new Set<string>()
  let lastError: Error | null = null

  for (const model of candidates) {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), attemptTimeoutMs)
    try {
      const res = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(bodyForModel(model, body)),
        signal: ctrl.signal,
      })
      if (!res.ok) {
        const detail = await readErrorDetail(res)
        // Chỉ 401 / 403 là lỗi xác thực / phân quyền của API Key -> dừng ngay, không cần thử model khác
        if (res.status === 401 || res.status === 403) {
          throw formatHttpError(res.status, detail, apiKey)
        }
        // Mọi lỗi theo từng model (404 không khả dụng, 429 hết quota model đó, 503 quá tải, 5xx, 400 không hỗ trợ tham số) -> thử model kế tiếp
        failed.add(model)
        lastError =
          res.status === 429
            ? formatHttpError(429, detail, apiKey)
            : res.status === 503
              ? new Error(`Model ${model} đang quá tải (503).`)
              : new Error(detail ? `${model}: ${detail}` : `Model ${model} lỗi (HTTP ${res.status}).`)
        continue
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
      }
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
      if (!text.trim()) {
        failed.add(model)
        lastError = new Error(`Model ${model} không trả về nội dung.`)
        continue
      }
      promoteModel(apiKey, models, model, failed)
      return { text, model }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        failed.add(model)
        lastError = new Error(`Model ${model} quá thời gian chờ.`)
        continue
      }
      // Lỗi 401/403 đã ném ở trên thì thoát luôn; lỗi mạng cục bộ cũng thử dừng gọn
      throw err instanceof Error ? err : new Error('Không gọi được Gemini.')
    } finally {
      window.clearTimeout(timer)
    }
  }
  throw lastError ?? new Error('Tất cả các model Gemini hiện đều quá tải hoặc không khả dụng. Vui lòng thử lại sau.')
}

function buildUnitPrompt(items: UnitQuery[], customBody?: string): string {
  const def = getPromptDef('note_unit')!
  const body = customBody?.trim() || def.defaultBody
  const lines = items.map((it, idx) => `${idx + 1}. ${it.text}${it.qty ? ` (số lượng: ${it.qty})` : ''}`).join('\n')
  return [def.lockedBefore, body, def.lockedAfter, '', 'Danh sách:', lines].join('\n')
}

function parseUnitArray(raw: string, expected: number): string[] {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  const start = stripped.indexOf('[')
  const end = stripped.lastIndexOf(']')
  if (start < 0 || end <= start) return []
  try {
    const parsed = JSON.parse(stripped.slice(start, end + 1))
    if (!Array.isArray(parsed)) return []
    return Array.from({ length: expected }, (_, i) => cleanUnit(parsed[i]))
  } catch {
    return []
  }
}

/**
 * Xác định đơn vị tính cho nhiều mục trong ĐÚNG 1 lần gọi Gemini API.
 * Trả về map `{ [sameKey(text)]: unit }` (chỉ gồm các mục có đơn vị hợp lệ).
 * Luôn fallback an toàn (trả `{}` khi chưa cấu hình, đang tắt, mất mạng hoặc lỗi API — không chặn thao tác lưu).
 */
export async function detectUnits(items: UnitQuery[]): Promise<Record<string, string>> {
  const unique: UnitQuery[] = []
  const seen = new Set<string>()
  for (const it of items) {
    const k = normKey(it.text)
    if (!k || seen.has(k)) continue
    seen.add(k)
    unique.push({ text: it.text.trim(), qty: it.qty?.trim() || undefined })
  }
  if (unique.length === 0) return {}

  try {
    const [cfg, body] = await Promise.all([loadGeminiConfig(), loadPromptBody('note_unit')])
    if (!cfg?.enabled || !cfg.apiKey) return {}
    const { text } = await callGemini(cfg.apiKey, {
      contents: [{ role: 'user', parts: [{ text: buildUnitPrompt(unique, body) }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    })
    const units = parseUnitArray(text, unique.length)
    const out: Record<string, string> = {}
    unique.forEach((it, i) => {
      const u = units[i]
      if (u) out[normKey(it.text)] = u
    })
    return out
  } catch (err) {
    console.warn('Gemini AI: không xác định được đơn vị tính', err)
    return {}
  }
}

// Kiểm tra kết nối API Key ở màn hình Cài đặt gia đình bằng GET /v1beta/models (KHÔNG gọi trực tiếp 1 model, tốn 0 token)
export async function testGeminiConnection(apiKey: string): Promise<GeminiTestResult> {
  const models = await listAvailableModels(apiKey, true)
  return {
    total: models.length,
    recommended: models[0],
    models: models.slice(0, 4),
  }
}

// ---- Trích xuất nguyên liệu từ tên món ăn (màn hình Thực đơn ăn dặm / Thêm-Sửa món ăn) ----

function cleanIngredient(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const s = raw
    .trim()
    .replace(/^[()[\]"'`.,;:\-•\s]+|[()[\]"'`.,;:\s]+$/g, '')
    .replace(/\s+/g, ' ')
  if (!s) return ''
  const clipped = s.length <= MAX_ING_LEN ? s : s.slice(0, MAX_ING_LEN).trim()
  return clipped[0].toLocaleUpperCase('vi') + clipped.slice(1)
}

export function buildDishIngredientsPrompt(items: DishIngredientQuery[], knownIngredients: string[], customBody?: string): string {
  const def = getPromptDef('baby_dish_ingredients')!
  const body = customBody?.trim() || def.defaultBody
  const lines = items
    .map((it, idx) => {
      const has = it.existing.length > 0 ? ` (đã có: ${it.existing.join(', ')})` : ' (chưa có nguyên liệu)'
      return `${idx + 1}. ${it.name}${has}`
    })
    .join('\n')

  const knownLine =
    knownIngredients.length > 0
      ? `Danh sách tên nguyên liệu gia đình đang dùng (nếu trùng ý thì ưu tiên dùng ĐÚNG cách viết trong danh sách này): ${knownIngredients.slice(0, 100).join(', ')}.`
      : ''

  return [def.lockedBefore, body, knownLine, def.lockedAfter, '', 'Danh sách món ăn:', lines].filter(Boolean).join('\n')
}

function parseDishIngredients(raw: string, expected: number): string[][] {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  const start = stripped.indexOf('[')
  const end = stripped.lastIndexOf(']')
  if (start < 0 || end <= start) return Array.from({ length: expected }, () => [])
  try {
    const parsed = JSON.parse(stripped.slice(start, end + 1))
    if (!Array.isArray(parsed)) return Array.from({ length: expected }, () => [])
    return Array.from({ length: expected }, (_, i) => {
      const row = parsed[i]
      if (!Array.isArray(row)) return []
      return row.map(cleanIngredient).filter(Boolean)
    })
  } catch {
    return Array.from({ length: expected }, () => [])
  }
}

/**
 * Gửi tất cả các món ăn cần trích xuất nguyên liệu trong ĐÚNG 1 lần gọi Gemini API.
 * Trả về mảng danh sách nguyên liệu MỚI (chưa có) theo đúng thứ tự `items`.
 * Chủ động bấm nút FAB nên nếu chưa có API Key hoặc lỗi mạng / API sẽ ném lỗi rõ ràng để màn hình báo cho người dùng.
 */
export async function extractDishIngredients(items: DishIngredientQuery[], knownIngredients: string[] = []): Promise<string[][]> {
  if (items.length === 0) return []
  const [cfg, body] = await Promise.all([loadGeminiConfig(), loadPromptBody('baby_dish_ingredients')])
  if (!cfg?.apiKey) {
    throw new Error('Chưa có API Key Gemini. Chủ gia đình vào Quản lý gia đình → Cài đặt gia đình → Gemini AI để thêm.')
  }
  const { text } = await callGemini(
    cfg.apiKey,
    {
      contents: [{ role: 'user', parts: [{ text: buildDishIngredientsPrompt(items, knownIngredients, body) }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    },
    ATTEMPT_TIMEOUT_MS,
  )
  return parseDishIngredients(text, items.length)
}

// ---- Gọi chung: gửi 1 câu lệnh, nhận về chữ JSON (đánh giá dinh dưỡng ở app Chăm con…) ----
// Tự thử model khác khi lỗi như các hàm trên. Chưa có API Key thì ném lỗi rõ ràng để màn hình báo.
export async function askGeminiJson(prompt: string, opts: { timeoutMs?: number; temperature?: number } = {}): Promise<string> {
  const cfg = await loadGeminiConfig()
  if (!cfg?.apiKey) {
    throw new Error('Chưa có API Key Gemini. Chủ gia đình vào Quản lý gia đình → Cài đặt gia đình → Gemini AI để thêm.')
  }
  const { text } = await callGemini(
    cfg.apiKey,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: opts.temperature ?? 0.2, responseMimeType: 'application/json' },
    },
    opts.timeoutMs ?? ATTEMPT_TIMEOUT_MS,
  )
  return text
}

// Tách phần JSON (object hoặc mảng) ra khỏi câu trả lời (có thể bọc trong ```json …```); không đọc được thì null
export function parseJsonLoose(raw: string): unknown {
  const s = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  const starts = [s.indexOf('{'), s.indexOf('[')].filter((i) => i >= 0)
  if (!starts.length) return null
  const start = Math.min(...starts)
  const end = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'))
  if (end <= start) return null
  try {
    return JSON.parse(s.slice(start, end + 1))
  } catch {
    return null
  }
}

// ---- Nhận diện món ăn + nguyên liệu từ hình ảnh buổi ăn dặm (Gemini Vision) ----

export interface RecognizedDish {
  name: string
  ingredients: string[]
}

function dataUrlToInlineData(dataUrl: string): { mimeType: string; data: string } | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl.trim())
  if (!m) return null
  return { mimeType: m[1], data: m[2] }
}

function cleanDishName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const s = raw
    .trim()
    .replace(/^[()[\]"'`.,;:\-•\s]+|[()[\]"'`.,;:\s]+$/g, '')
    .replace(/\s+/g, ' ')
  if (!s) return ''
  const clipped = s.length <= MAX_DISH_LEN ? s : s.slice(0, MAX_DISH_LEN).trim()
  return clipped[0].toLocaleUpperCase('vi') + clipped.slice(1)
}

function buildMealPhotoPrompt(knownDishes: string[], knownIngredients: string[], customBody?: string): string {
  const def = getPromptDef('baby_meal_photo_dishes')!
  const body = customBody?.trim() || def.defaultBody
  const dishHint =
    knownDishes.length > 0
      ? `Danh sách món ăn gia đình hay nấu (ưu tiên dùng đúng tên nếu khớp): ${knownDishes.slice(0, 80).join(', ')}.`
      : ''
  const ingHint =
    knownIngredients.length > 0
      ? `Danh sách nguyên liệu gia đình đang dùng (ưu tiên dùng đúng cách viết nếu khớp): ${knownIngredients.slice(0, 100).join(', ')}.`
      : ''
  return [def.lockedBefore, body, dishHint, ingHint, def.lockedAfter].filter(Boolean).join('\n')
}

function parseRecognizedDishes(raw: string): RecognizedDish[] {
  const parsed = parseJsonLoose(raw)
  if (!Array.isArray(parsed)) return []
  const seen = new Set<string>()
  const out: RecognizedDish[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const rec = item as { name?: unknown; ingredients?: unknown }
    const name = cleanDishName(rec.name)
    if (!name) continue
    const k = normKey(name)
    if (seen.has(k)) continue
    seen.add(k)
    const ingSeen = new Set<string>()
    const ingredients: string[] = []
    if (Array.isArray(rec.ingredients)) {
      for (const rawIng of rec.ingredients) {
        const ing = cleanIngredient(rawIng)
        const ik = normKey(ing)
        if (!ing || ingSeen.has(ik)) continue
        ingSeen.add(ik)
        ingredients.push(ing)
      }
    }
    out.push({ name, ingredients })
  }
  return out
}

/**
 * Gửi 1–2 hình ảnh của 1 buổi ăn dặm trong ĐÚNG 1 lần gọi Gemini Vision để nhận diện danh sách món ăn & nguyên liệu.
 */
export async function recognizeMealPhotoDishes(
  photoDataUrls: string[],
  knownDishes: string[] = [],
  knownIngredients: string[] = [],
): Promise<RecognizedDish[]> {
  const imageParts = photoDataUrls
    .map(dataUrlToInlineData)
    .filter((x): x is { mimeType: string; data: string } => !!x)
    .map((inlineData) => ({ inlineData }))
  if (imageParts.length === 0) throw new Error('Buổi ăn chưa có hình ảnh hợp lệ để nhận diện.')

  const [cfg, body] = await Promise.all([loadGeminiConfig(), loadPromptBody('baby_meal_photo_dishes')])
  if (!cfg?.apiKey) {
    throw new Error('Chưa có API Key Gemini. Chủ gia đình vào Quản lý gia đình → Cài đặt gia đình → Gemini AI để thêm.')
  }

  const prompt = buildMealPhotoPrompt(knownDishes, knownIngredients, body)
  const { text } = await callGemini(
    cfg.apiKey,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }, ...imageParts] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    },
    VISION_TIMEOUT_MS,
    true,
  )
  return parseRecognizedDishes(text)
}
