import { useRef, useState, type PointerEvent } from 'react'
import { formatMeasure } from './data/growth'
import type { GrowthMonth } from './data/growthReport'

// Biểu đồ đường TỐC ĐỘ TĂNG mỗi tháng của chiều cao (cm/tháng, trục trái) và cân nặng (kg/tháng, trục phải), chung 1 khung (SVG tự vẽ).
// - Vạch 0 của 2 trục luôn THẲNG HÀNG (đậm hơn lưới): đường sát vạch 0 = tháng con chững lại, đường lên cao = tháng con lớn nhanh
// - Điểm của tháng chững lại có viền vàng
// - Chạm / kéo trên biểu đồ: vạch dọc + khung số liệu của tháng đó

export const HEIGHT_COLOR = '#3987e5'
export const WEIGHT_COLOR = '#d95926'
const STALL_COLOR = '#fcd34d'

const W = 340
const H = 200
const PAD = { left: 34, right: 34, top: 12, bottom: 22 }
const SURFACE = '#272463' // màu nền panel phía sau (viền quanh điểm)

// Giá trị lớn nhất trục dọc làm tròn đẹp (1, 2, 2.5, 5 x 10^n)
function niceMax(v: number, fallback: number) {
  if (v <= 0) return fallback
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p
  return 10 * p
}

const fmtRate = (v: number) => `${v > 0 ? '+' : ''}${formatMeasure(Math.round(v * 100) / 100)}`

export function GrowthChart({ months, height = 'h-52' }: { months: GrowthMonth[]; height?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const n = months.length

  const hs = months.map((m) => m.heightRate).filter((v): v is number => v !== null)
  const ws = months.map((m) => m.weightRate).filter((v): v is number => v !== null)
  const hMax = niceMax(Math.max(0, ...hs), 2)
  const wMax = niceMax(Math.max(0, ...ws), 0.5)
  // Phần âm (sụt cân / đo thấp hơn) theo bậc 1/4, chung cho 2 trục để vạch 0 thẳng hàng
  const neg = Math.min(1, Math.ceil(Math.max(0, -Math.min(0, ...hs) / hMax, -Math.min(0, ...ws) / wMax) * 4) / 4)
  // Toạ độ dọc theo tỉ lệ f của trục (−neg … 1)
  const yf = (f: number) => PAD.top + ((1 - f) / (1 + neg)) * (H - PAD.top - PAD.bottom)
  const fracs: number[] = []
  for (let f = -neg; f <= 1.0001; f += 0.25) fracs.push(Math.round(f * 100) / 100)

  const x = (i: number) => (n <= 1 ? (PAD.left + W - PAD.right) / 2 : PAD.left + (i * (W - PAD.left - PAD.right)) / (n - 1))
  // Nhãn tháng thưa ra khi nhiều tháng (tối đa ~7 nhãn)
  const every = Math.max(1, Math.ceil(n / 7))

  function pick(e: PointerEvent<SVGSVGElement>) {
    const box = ref.current?.getBoundingClientRect()
    if (!box || n === 0) return
    const vx = ((e.clientX - box.left) / box.width) * W
    const i = n <= 1 ? 0 : Math.round(((vx - PAD.left) / (W - PAD.left - PAD.right)) * (n - 1))
    setHover(Math.max(0, Math.min(n - 1, i)))
  }

  // Đường nối các tháng có số liệu (tháng thiếu thì nối thẳng qua: tốc độ đã chia đều cho các tháng bị thiếu)
  const path = (pick: (m: GrowthMonth) => number | null, max: number) =>
    months
      .map((m, i) => ({ v: pick(m), i }))
      .filter((p): p is { v: number; i: number } => p.v !== null)
      .map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${yf(p.v / max).toFixed(1)}`)
      .join('')

  const lines = [
    { id: 'h', color: HEIGHT_COLOR, max: hMax, get: (m: GrowthMonth) => m.heightRate, stall: (m: GrowthMonth) => m.heightStall },
    { id: 'w', color: WEIGHT_COLOR, max: wMax, get: (m: GrowthMonth) => m.weightRate, stall: (m: GrowthMonth) => m.weightStall },
  ]
  const cur = hover === null ? null : months[hover]

  return (
    // Kéo ngang trên biểu đồ là dò số liệu, không phải vuốt sang màn hình bên cạnh
    <div className={`relative ${height}`} data-no-swipe>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-full w-full touch-none select-none"
        role="img"
        aria-label="Biểu đồ tốc độ tăng chiều cao và cân nặng mỗi tháng"
        onPointerDown={pick}
        onPointerMove={(e) => (e.buttons || e.pointerType === 'mouse') && pick(e)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
      >
        {/* Lưới ngang; trái = cm/tháng (màu chiều cao), phải = kg/tháng (màu cân nặng); vạch 0 đậm hơn */}
        {fracs.map((f) => (
          <g key={f}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={yf(f)}
              y2={yf(f)}
              stroke={f === 0 ? 'rgb(255 255 255 / 0.45)' : 'rgb(255 255 255 / 0.12)'}
              strokeWidth={1}
            />
            <text x={PAD.left - 5} y={yf(f) + 3} textAnchor="end" fontSize={9} fill={HEIGHT_COLOR}>
              {formatMeasure(Math.round(f * hMax * 100) / 100)}
            </text>
            <text x={W - PAD.right + 5} y={yf(f) + 3} textAnchor="start" fontSize={9} fill={WEIGHT_COLOR}>
              {formatMeasure(Math.round(f * wMax * 100) / 100)}
            </text>
          </g>
        ))}
        {months.map((m, i) =>
          i % every === 0 || i === n - 1 ? (
            <text key={m.key} x={x(i)} y={H - 6} textAnchor="middle" fontSize={9} fill={hover === i ? '#ffffff' : 'rgb(255 255 255 / 0.55)'}>
              {m.short}
            </text>
          ) : null,
        )}

        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} stroke="rgb(255 255 255 / 0.45)" strokeWidth={1} strokeDasharray="3 3" />
        )}

        {lines.map((l) => (
          <g key={l.id}>
            <path d={path(l.get, l.max)} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {months.map((m, i) => {
              const v = l.get(m)
              if (v === null) return null
              return (
                <circle
                  key={m.key}
                  cx={x(i)}
                  cy={yf(v / l.max)}
                  r={hover === i ? 5 : 4}
                  fill={l.color}
                  stroke={l.stall(m) ? STALL_COLOR : SURFACE}
                  strokeWidth={2}
                />
              )
            })}
          </g>
        ))}
      </svg>

      {/* Khung số liệu của tháng đang dò */}
      {cur && (
        <div
          className={`pointer-events-none absolute top-1 w-52 rounded-xl border border-white/20 bg-indigo-950/90 p-2 text-xs shadow-lg ${
            hover !== null && hover > (n - 1) / 2 ? 'left-10' : 'right-10'
          }`}
        >
          <p className="mb-1 font-semibold">
            {cur.label}
            {cur.gap > 1 && <span className="font-normal text-white/60"> · TB {cur.gap} tháng</span>}
          </p>
          <ReadLine color={HEIGHT_COLOR} label="Cao" value={cur.height} unit="cm" rate={cur.heightRate} stall={cur.heightStall} />
          <ReadLine color={WEIGHT_COLOR} label="Nặng" value={cur.weight} unit="kg" rate={cur.weightRate} stall={cur.weightStall} />
        </div>
      )}
    </div>
  )
}

function ReadLine({ color, label, value, unit, rate, stall }: { color: string; label: string; value: number | null; unit: string; rate: number | null; stall: boolean }) {
  return (
    <p className="flex items-center gap-1.5 leading-5">
      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
      <span className="w-9 shrink-0 text-white/70">{label}</span>
      <span className="min-w-0 flex-1 truncate font-semibold">
        {value === null ? '—' : `${formatMeasure(value)} ${unit}`}
        {rate !== null && <span className={stall ? 'text-amber-200' : 'text-white/70'}> ({fmtRate(rate)}/th)</span>}
      </span>
    </p>
  )
}
