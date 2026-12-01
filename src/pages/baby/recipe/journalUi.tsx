import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { isShortcutEntry } from '../../../lib/shortcuts'

// Giao diện riêng của NHẬT KÝ CÔNG THỨC, kiểu ứng dụng Nhật ký (Journal) của Apple: nền KEM sáng, thẻ trắng bo tròn, chữ đậm,
// khoảng cách rộng. Đây là NGOẠI LỆ có chủ đích (người dùng yêu cầu) của quy ước mục 5 (nền gradient tối + glass, không bo góc):
// cả màn hình nằm trong vùng `data-round` nên các góc bo tròn được giữ, nền kem phủ kín bầu trời sao.

export const CARD = 'rounded-3xl bg-white shadow-[0_6px_24px_rgba(68,52,24,0.08)] ring-1 ring-black/[0.03]'
export const MUTED = 'text-stone-500'
export const ACCENT = 'text-violet-600'
export const INPUT =
  'h-11 rounded-2xl bg-white px-4 text-base text-stone-900 placeholder-stone-400 outline-none ring-1 ring-stone-200 transition focus:ring-2 focus:ring-violet-400'

// Khung trang: cao đúng màn hình, không cuộn (chỉ phần ScrollArea bên trong cuộn) — như PageShell nhưng nền kem
export function JournalShell({ children }: { children: ReactNode }) {
  return (
    <div data-round data-no-swipe className="h-full w-full overflow-hidden bg-[#F7F3EA] text-stone-900">
      <main className="mx-auto flex h-full w-full max-w-md flex-col gap-3 overflow-hidden px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] [&>*]:shrink-0">
        {children}
      </main>
    </div>
  )
}

// Thanh trên: [‹ tròn] … [right]; dưới là tiêu đề lớn đậm + dòng phụ (như Apple Journal)
export function JournalHeader({ backTo, title, subtitle, right }: { backTo: string; title?: string; subtitle?: ReactNode; right?: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <header className="space-y-1">
      <div className="flex h-10 items-center gap-2">
        <Link to={isShortcutEntry(pathname) ? '/' : backTo} aria-label="Quay lại" className={`flex h-10 w-10 items-center justify-center rounded-full bg-white text-stone-700 shadow-sm ring-1 ring-black/5 active:scale-95`}>
          <JIcon name="back" className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1" />
        {right}
      </div>
      {title && <h1 className="truncate text-[32px] leading-10 font-bold tracking-tight">{title}</h1>}
      {subtitle && <p className={`truncate text-sm leading-5 ${MUTED}`}>{subtitle}</p>}
    </header>
  )
}

export function Chip({ active, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`h-9 rounded-full px-3.5 text-sm font-medium transition active:scale-95 ${
        active ? 'bg-violet-600 text-white shadow-sm' : 'bg-white text-stone-700 ring-1 ring-stone-200'
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

export function Tag({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-6 items-center rounded-full bg-violet-50 px-2.5 text-xs font-medium text-violet-700">{children}</span>
}

export function LightSkeleton({ className = '' }: { className?: string }) {
  return <span className={`block animate-pulse rounded-xl bg-stone-200/80 ${className}`} />
}

// Icon nét đơn giản cho màn hình nhật ký (24×24, currentColor)
const PATHS: Record<string, string[]> = {
  back: ['M15 5l-7 7 7 7'],
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  photo: ['M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z', 'M4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 18', 'M15.5 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'],
  camera: ['M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z', 'M12 16a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z'],
  stop: ['M7 7h10v10H7z'],
  plus: ['M12 5v14', 'M5 12h14'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  list: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'],
  steps: ['M5 5h3v3H5z', 'M11 6.5h8', 'M5 11h3v3H5z', 'M11 12.5h8', 'M5 17h3v3H5z', 'M11 18.5h8'],
  note: ['M5 4h10l4 4v12H5z', 'M15 4v4h4', 'M8 12h8', 'M8 16h5'],
  trash: ['M5 7h14', 'M10 7V5h4v2', 'M7 7l1 12h8l1-12'],
  clock: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 8v4l3 2'],
  bowl: ['M4 11h16a8 8 0 0 1-16 0z', 'M9 7c0-1.5 1-2 1-3', 'M13 7c0-1.5 1-2 1-3'],
}
export function JIcon({ name, className = 'h-6 w-6' }: { name: keyof typeof PATHS | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {(PATHS[name] ?? []).map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
