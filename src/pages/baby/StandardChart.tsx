import { useRef, useState, type PointerEvent } from 'react'
import { formatMeasure } from './data/growth'
import { STATUS_COLOR, STATUS_TEXT, standardAt, standardOf, statusOf, type Measure } from './data/whoStandards'

// Biểu đồ đường SO VỚI CHUẨN WHO theo THÁNG TUỔI (SVG tự vẽ), dùng cho chiều cao và cân nặng:
// - VÙNG XANH = khoảng đạt chuẩn, giữa GIỚI HẠN DƯỚI (−2SD) và GIỚI HẠN TRÊN (+2SD) của trẻ cùng tuổi, cùng giới (không vẽ đường trung bình)
// - Đường trắng nối các lần đo của con; ĐIỂM tô màu theo mức: xanh lá = đạt chuẩn, cam = dưới chuẩn, đỏ = vượt chuẩn
// - Lần đo mới nhất là điểm to có viền
// - Chạm / kéo: chọn lần đo gần nhất, khung số liệu: số đo của con + khoảng chuẩn ở tuổi đó + mức

export interface StandardPoint {
  month: number // tháng tuổi (có lẻ) lúc đo
  value: number
  age: string // "8 tháng 12 ngày tuổi"
  date: string // "YYYY-MM-DD"
}

const W = 340
const H = 200
const PAD = { left: 12, right: 34, top: 12, bottom: 24 }
const SURFACE = '#272463'
const BAND = 'rgb(103 232 249 / 0.2)' // xanh nhạt của vùng chuẩn (giống mẫu)
const BAND_EDGE = 'rgb(103 232 249 / 0.45)'

// Bước chia trục dọc đẹp (1, 2, 5 x 10^n) để có khoảng 4–5 vạch
function niceStep(span: number) {
  const raw = span / 4
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p
  return 10 * p
}

export function StandardChart({
  measure,
  gender,
  points,
  unit,
  height = 'h-44',
}: {
  measure: Measure
  gender: string
  points: StandardPoint[] // tăng dần theo tuổi
  unit: string
  height?: string
}) {
  const ref = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const table = standardOf(measure, gender)

  // Trục ngang: từ vài tháng trước lần đo đầu tới sau lần đo cuối vài tháng, trong 0–60 tháng
  const first = points[0]?.month ?? 0
  const last = points[points.length - 1]?.month ?? 0
  const x0 = Math.max(0, Math.floor(first) - 1)
  const x1 = Math.min(60, Math.max(x0 + 6, Math.ceil(last) + 3))
  const x = (m: number) => PAD.left + ((m - x0) / (x1 - x0)) * (W - PAD.left - PAD.right)

  // Giới hạn dưới / trên lấy mẫu mỗi 0,5 tháng
  const samples: { m: number; low: number; high: number }[] = []
  for (let m = x0; m <= x1 + 0.001; m += 0.5) {
    const s = standardAt(table, m)
    if (s) samples.push({ m, low: s.low, high: s.high })
  }

  // Trục dọc (bên phải như mẫu): bao cả vùng chuẩn lẫn số đo của con
  const vals = [...samples.flatMap((p) => [p.low, p.high]), ...points.map((p) => p.value)]
  const step = niceStep(Math.max(...vals) - Math.min(...vals) || 1)
  const yMin = Math.floor(Math.min(...vals) / step) * step
  const yMax = Math.ceil(Math.max(...vals) / step) * step
  const y = (v: number) => PAD.top + (1 - (v - yMin) / (yMax - yMin)) * (H - PAD.top - PAD.bottom)
  const yTicks: number[] = []
  for (let v = yMin; v <= yMax + step / 1000; v += step) yTicks.push(Math.round(v * 100) / 100)

  // Nhãn tháng tuổi: tối đa ~8 nhãn
  const xStep = [1, 2, 3, 6, 12].find((s) => (x1 - x0) / s <= 8) ?? 12
  const xTicks: number[] = []
  for (let m = Math.ceil(x0 / xStep) * xStep; m <= x1; m += xStep) xTicks.push(m)

  const edge = (get: (p: { low: number; high: number }) => number) =>
    samples.map((p, i) => `${i ? 'L' : 'M'}${x(p.m).toFixed(1)},${y(get(p)).toFixed(1)}`).join('')
  const band =
    samples.length > 1
      ? `${edge((p) => p.high)}${[...samples]
          .reverse()
          .map((p) => `L${x(p.m).toFixed(1)},${y(p.low).toFixed(1)}`)
          .join('')}Z`
      : ''

  function pick(e: PointerEvent<SVGSVGElement>) {
    const box = ref.current?.getBoundingClientRect()
    if (!box || points.length === 0) return
    const vx = ((e.clientX - box.left) / box.width) * W
    let best = 0
    points.forEach((p, i) => {
      if (Math.abs(x(p.month) - vx) < Math.abs(x(points[best].month) - vx)) best = i
    })
    setHover(best)
  }

  const statusAt = (p: StandardPoint) => {
    const s = standardAt(table, p.month)
    return s ? statusOf(p.value, s) : 'normal'
  }
  const cur = hover === null ? null : points[hover]
  const curStd = cur ? standardAt(table, cur.month) : null

  return (
    <div className={`relative ${height}`} data-no-swipe>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-full w-full touch-none select-none"
        role="img"
        aria-label={`Biểu đồ ${measure === 'height' ? 'chiều cao' : 'cân nặng'} của con so với chuẩn WHO`}
        onPointerDown={pick}
        onPointerMove={(e) => (e.buttons || e.pointerType === 'mouse') && pick(e)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
      >
        {/* Lưới nét đứt mờ, số ở bên phải */}
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="rgb(255 255 255 / 0.12)" strokeWidth={1} strokeDasharray="3 3" />
            <text x={W - PAD.right + 5} y={y(v) + 3} textAnchor="start" fontSize={9} fill="rgb(255 255 255 / 0.6)">
              {formatMeasure(v)}
            </text>
          </g>
        ))}
        {xTicks.map((m) => (
          <g key={m}>
            <line x1={x(m)} x2={x(m)} y1={PAD.top} y2={H - PAD.bottom} stroke="rgb(255 255 255 / 0.08)" strokeWidth={1} strokeDasharray="3 3" />
            <text x={x(m)} y={H - 10} textAnchor="middle" fontSize={9} fill="rgb(255 255 255 / 0.6)">
              {m}
            </text>
          </g>
        ))}
        <text x={W - 2} y={H - 10} textAnchor="end" fontSize={8} fill="rgb(255 255 255 / 0.5)">
          tháng
        </text>
        <text x={W - 2} y={PAD.top - 2} textAnchor="end" fontSize={8} fill="rgb(255 255 255 / 0.5)">
          {unit}
        </text>

        {/* Vùng đạt chuẩn: giới hạn dưới → giới hạn trên */}
        <path d={band} fill={BAND} stroke="none" />
        <path d={edge((p) => p.low)} fill="none" stroke={BAND_EDGE} strokeWidth={1} />
        <path d={edge((p) => p.high)} fill="none" stroke={BAND_EDGE} strokeWidth={1} />

        {cur && <line x1={x(cur.month)} x2={x(cur.month)} y1={PAD.top} y2={H - PAD.bottom} stroke="rgb(255 255 255 / 0.5)" strokeWidth={1} strokeDasharray="3 3" />}

        {/* Số đo của con */}
        <path
          d={points.map((p, i) => `${i ? 'L' : 'M'}${x(p.month).toFixed(1)},${y(p.value).toFixed(1)}`).join('')}
          fill="none"
          stroke="rgb(255 255 255 / 0.85)"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {points.map((p, i) => {
          const latest = i === points.length - 1
          return (
            <circle
              key={i}
              cx={x(p.month)}
              cy={y(p.value)}
              r={latest ? 6.5 : hover === i ? 5 : 4}
              fill={STATUS_COLOR[statusAt(p)]}
              stroke={latest ? '#ffffff' : SURFACE}
              strokeWidth={2}
            />
          )
        })}
      </svg>

      {cur && curStd && (
        <div
          className={`pointer-events-none absolute top-1 w-52 rounded-xl border border-white/20 bg-indigo-950/90 p-2 text-xs leading-5 shadow-lg ${
            x(cur.month) > W / 2 ? 'left-1' : 'right-10'
          }`}
        >
          <p className="font-semibold">{cur.age}</p>
          <p>
            <span className="text-white/70">Con: </span>
            <span className="font-semibold">
              {formatMeasure(cur.value)} {unit}
            </span>
          </p>
          <p>
            <span className="text-white/70">Chuẩn: </span>
            <span className="font-semibold">
              {formatMeasure(Math.round(curStd.low * 10) / 10)} – {formatMeasure(Math.round(curStd.high * 10) / 10)} {unit}
            </span>
          </p>
          <p className="font-semibold" style={{ color: STATUS_COLOR[statusOf(cur.value, curStd)] }}>
            {STATUS_TEXT[measure][statusOf(cur.value, curStd)]}
          </p>
        </div>
      )}
    </div>
  )
}
