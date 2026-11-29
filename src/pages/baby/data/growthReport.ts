import type { GrowthRecord } from './growth'

// Số liệu cho màn hình Báo cáo phát triển: chiều cao / cân nặng THEO THÁNG và tốc độ tăng mỗi tháng.
// - Mỗi tháng lấy lần đo CUỐI CÙNG trong tháng (chiều cao và cân nặng tính riêng, lần ghi chỉ có 1 số đo vẫn dùng được)
// - Tốc độ = (số đo tháng này − số đo lần trước) / số tháng cách nhau (bỏ đo 2 tháng thì chia đôi, `gap`)
// - Chỉ các tháng CÓ đo mới thành 1 điểm; tháng đầu tiên chưa có tốc độ

// Ngưỡng "chững lại" (tăng ít hơn hoặc bằng mức này trong 1 tháng)
export const STALL = { height: 0.2, weight: 0.05 } // cm / tháng, kg / tháng

export interface GrowthMonth {
  key: string // "YYYY-MM"
  label: string // "Tháng 3/2026"
  short: string // "3/26"
  height: number | null
  weight: number | null
  heightRate: number | null // cm / tháng
  weightRate: number | null // kg / tháng
  heightStall: boolean
  weightStall: boolean
  gap: number // số tháng tính từ lần đo trước (lấy lớn hơn giữa chiều cao / cân nặng)
}

const monthIndex = (key: string) => {
  const [y, m] = key.split('-').map(Number)
  return y * 12 + (m - 1)
}

export function growthMonths(records: GrowthRecord[]): GrowthMonth[] {
  // Cũ → mới; cùng ngày thì thẻ ghi sau đứng sau (đè lên)
  const asc = [...records].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))
  const byMonth = new Map<string, { height: number | null; weight: number | null }>()
  for (const r of asc) {
    if (r.height === null && r.weight === null) continue
    const key = r.date.slice(0, 7)
    const cur = byMonth.get(key) ?? { height: null, weight: null }
    if (r.height !== null) cur.height = r.height
    if (r.weight !== null) cur.weight = r.weight
    byMonth.set(key, cur)
  }

  const out: GrowthMonth[] = []
  let lastH: { v: number; at: number } | null = null
  let lastW: { v: number; at: number } | null = null
  for (const key of [...byMonth.keys()].sort()) {
    const { height, weight } = byMonth.get(key)!
    const at = monthIndex(key)
    let heightRate: number | null = null
    let weightRate: number | null = null
    let gap = 0
    if (height !== null) {
      if (lastH) {
        gap = Math.max(gap, at - lastH.at)
        heightRate = (height - lastH.v) / (at - lastH.at)
      }
      lastH = { v: height, at }
    }
    if (weight !== null) {
      if (lastW) {
        gap = Math.max(gap, at - lastW.at)
        weightRate = (weight - lastW.v) / (at - lastW.at)
      }
      lastW = { v: weight, at }
    }
    const [y, m] = key.split('-')
    out.push({
      key,
      label: `Tháng ${Number(m)}/${y}`,
      short: `${Number(m)}/${y.slice(2)}`,
      height,
      weight,
      heightRate,
      weightRate,
      heightStall: heightRate !== null && heightRate <= STALL.height,
      weightStall: weightRate !== null && weightRate <= STALL.weight,
      gap,
    })
  }
  return out
}
