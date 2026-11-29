// Chuẩn tăng trưởng của WHO (WHO Child Growth Standards 2006; Bộ Y tế Việt Nam cũng dùng chuẩn này), trẻ 0–60 tháng tuổi:
// chiều dài / chiều cao theo tuổi (cm) và cân nặng theo tuổi (kg), riêng bé trai / bé gái.
// Mỗi mốc = [tháng tuổi, −2SD, trung bình (median), +2SD], làm tròn 1 chữ số thập phân. Giữa các mốc thì nội suy tuyến tính.
// Trong khoảng −2SD … +2SD = đạt chuẩn; dưới −2SD = thấp còi / nhẹ cân; trên +2SD = vượt chuẩn.
// (0–24 tháng là chiều dài nằm, sau 24 tháng là chiều cao đứng — theo đúng bảng WHO.)

export type Band = [month: number, low: number, median: number, high: number]

const HEIGHT_BOY: Band[] = [
  [0, 46.1, 49.9, 53.7], [1, 50.8, 54.7, 58.6], [2, 54.4, 58.4, 62.4], [3, 57.3, 61.4, 65.5], [4, 59.7, 63.9, 68.0],
  [5, 61.7, 65.9, 70.1], [6, 63.3, 67.6, 71.9], [7, 64.8, 69.2, 73.5], [8, 66.2, 70.6, 75.0], [9, 67.5, 72.0, 76.5],
  [10, 68.7, 73.3, 77.9], [11, 69.9, 74.5, 79.2], [12, 71.0, 75.7, 80.5], [13, 72.1, 76.9, 81.8], [14, 73.1, 78.0, 83.0],
  [15, 74.1, 79.1, 84.2], [16, 75.0, 80.2, 85.4], [17, 76.0, 81.2, 86.5], [18, 76.9, 82.3, 87.7], [19, 77.7, 83.2, 88.8],
  [20, 78.6, 84.2, 89.8], [21, 79.4, 85.1, 90.9], [22, 80.2, 86.0, 91.9], [23, 81.0, 86.9, 92.9], [24, 81.7, 87.8, 93.9],
  [30, 85.1, 91.9, 98.7], [36, 88.7, 96.1, 103.5], [42, 91.9, 99.9, 107.8], [48, 94.9, 103.3, 111.7], [54, 97.8, 106.7, 115.6],
  [60, 100.7, 110.0, 119.2],
]
const HEIGHT_GIRL: Band[] = [
  [0, 45.4, 49.1, 52.9], [1, 49.8, 53.7, 57.6], [2, 53.0, 57.1, 61.1], [3, 55.6, 59.8, 64.0], [4, 57.8, 62.1, 66.4],
  [5, 59.6, 64.0, 68.5], [6, 61.2, 65.7, 70.3], [7, 62.7, 67.3, 71.9], [8, 64.0, 68.7, 73.5], [9, 65.3, 70.1, 75.0],
  [10, 66.5, 71.5, 76.4], [11, 67.7, 72.8, 77.8], [12, 68.9, 74.0, 79.2], [13, 70.0, 75.2, 80.5], [14, 71.0, 76.4, 81.7],
  [15, 72.0, 77.5, 83.0], [16, 73.0, 78.6, 84.2], [17, 74.0, 79.7, 85.4], [18, 74.9, 80.7, 86.5], [19, 75.8, 81.7, 87.6],
  [20, 76.7, 82.7, 88.7], [21, 77.5, 83.7, 89.8], [22, 78.4, 84.6, 90.8], [23, 79.2, 85.5, 91.9], [24, 80.0, 86.4, 92.9],
  [30, 83.6, 90.7, 97.7], [36, 87.4, 95.1, 102.7], [42, 90.9, 99.0, 107.2], [48, 94.1, 102.7, 111.3], [54, 97.1, 106.2, 115.2],
  [60, 99.9, 109.4, 118.9],
]
const WEIGHT_BOY: Band[] = [
  [0, 2.5, 3.3, 4.4], [1, 3.4, 4.5, 5.8], [2, 4.3, 5.6, 7.1], [3, 5.0, 6.4, 8.0], [4, 5.6, 7.0, 8.7],
  [5, 6.0, 7.5, 9.3], [6, 6.4, 7.9, 9.8], [7, 6.7, 8.3, 10.3], [8, 6.9, 8.6, 10.7], [9, 7.1, 8.9, 11.0],
  [10, 7.4, 9.2, 11.4], [11, 7.6, 9.4, 11.7], [12, 7.7, 9.6, 12.0], [13, 7.9, 9.9, 12.3], [14, 8.1, 10.1, 12.6],
  [15, 8.3, 10.3, 12.8], [16, 8.4, 10.5, 13.1], [17, 8.6, 10.7, 13.4], [18, 8.8, 10.9, 13.7], [19, 8.9, 11.1, 13.9],
  [20, 9.1, 11.3, 14.2], [21, 9.2, 11.5, 14.5], [22, 9.4, 11.8, 14.7], [23, 9.5, 12.0, 15.0], [24, 9.7, 12.2, 15.3],
  [30, 10.5, 13.3, 16.9], [36, 11.3, 14.3, 18.3], [42, 12.0, 15.3, 19.7], [48, 12.7, 16.3, 21.2], [54, 13.4, 17.3, 22.7],
  [60, 14.1, 18.3, 24.2],
]
const WEIGHT_GIRL: Band[] = [
  [0, 2.4, 3.2, 4.2], [1, 3.2, 4.2, 5.5], [2, 3.9, 5.1, 6.6], [3, 4.5, 5.8, 7.5], [4, 5.0, 6.4, 8.2],
  [5, 5.4, 6.9, 8.8], [6, 5.7, 7.3, 9.3], [7, 6.0, 7.6, 9.8], [8, 6.3, 7.9, 10.2], [9, 6.5, 8.2, 10.5],
  [10, 6.7, 8.5, 10.9], [11, 6.9, 8.7, 11.2], [12, 7.0, 8.9, 11.5], [13, 7.2, 9.2, 11.8], [14, 7.4, 9.4, 12.1],
  [15, 7.6, 9.6, 12.4], [16, 7.7, 9.8, 12.6], [17, 7.9, 10.0, 12.9], [18, 8.1, 10.2, 13.2], [19, 8.2, 10.4, 13.5],
  [20, 8.4, 10.6, 13.7], [21, 8.6, 10.9, 14.0], [22, 8.7, 11.1, 14.3], [23, 8.9, 11.3, 14.6], [24, 9.0, 11.5, 14.8],
  [30, 9.9, 12.7, 16.5], [36, 10.8, 13.9, 18.1], [42, 11.6, 15.0, 19.8], [48, 12.3, 16.1, 21.5], [54, 13.0, 17.2, 23.2],
  [60, 13.7, 18.2, 24.9],
]

export type Measure = 'height' | 'weight'
export const MAX_STANDARD_MONTH = 60

export function standardOf(measure: Measure, gender: string): Band[] {
  const girl = gender === 'female'
  return measure === 'height' ? (girl ? HEIGHT_GIRL : HEIGHT_BOY) : girl ? WEIGHT_GIRL : WEIGHT_BOY
}

// Chuẩn tại tháng tuổi bất kỳ (có lẻ), nội suy giữa 2 mốc; ngoài 0–60 tháng thì null
export function standardAt(table: Band[], month: number): { low: number; median: number; high: number } | null {
  if (month < 0 || month > MAX_STANDARD_MONTH) return null
  let i = 0
  while (i < table.length - 2 && table[i + 1][0] < month) i++
  const [m0, l0, md0, h0] = table[i]
  const [m1, l1, md1, h1] = table[i + 1]
  const t = Math.max(0, Math.min(1, (month - m0) / (m1 - m0)))
  return { low: l0 + (l1 - l0) * t, median: md0 + (md1 - md0) * t, high: h0 + (h1 - h0) * t }
}

export type StandardStatus = 'below' | 'normal' | 'above'

// So số đo với chuẩn: dưới giới hạn dưới (−2SD) / trong vùng chuẩn / trên giới hạn trên (+2SD)
export function statusOf(value: number, s: { low: number; high: number }): StandardStatus {
  if (value < s.low) return 'below'
  if (value > s.high) return 'above'
  return 'normal'
}

// Tên 3 mức (thanh 3 mức + nhãn trạng thái)
export const STATUS_TEXT: Record<Measure, Record<StandardStatus, string>> = {
  height: { below: 'Thấp còi', normal: 'Đạt chuẩn', above: 'Cao vượt chuẩn' },
  weight: { below: 'Nhẹ cân', normal: 'Đạt chuẩn', above: 'Thừa cân' },
}

// Màu theo mức: xanh lá = đạt chuẩn, cam = dưới chuẩn, đỏ = vượt chuẩn
export const STATUS_COLOR: Record<StandardStatus, string> = { below: '#f59e0b', normal: '#22c55e', above: '#ef4444' }
