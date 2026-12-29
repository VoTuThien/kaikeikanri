import { useState } from 'react'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { FeatureTile, FeatureTileSkeleton, type Feature } from '../../components/FeatureTile'
import { PageShell } from '../../components/PageShell'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Skeleton } from '../../components/ui/Skeleton'
import { SIZE } from '../../components/ui/sizes'
import { formatMoney } from '../../lib/format'
import { useFund } from './data/FundContext'

// 12 ô chức năng xếp lưới 3 cột × 4 hàng đều nhau cho vừa màn hình iPhone; chữ gợi ý ngắn để không bị cắt
const FEATURES: Feature[] = [
  { icon: '🔍', label: 'Tra cứu', hint: 'Lịch sử', to: '/fund/history' },
  { icon: '📊', label: 'Thống kê', hint: 'Số dư theo tháng', to: '/fund/stats' },
  { icon: '➖', label: 'Rút quỹ', hint: 'Lấy tiền ra', to: '/fund/withdraw' },
  { icon: '🧾', label: 'Đọc hoá đơn', hint: 'Chụp để rút', to: '/fund/receipt' },
  { icon: '➕', label: 'Nạp quỹ', hint: 'Thêm tiền', to: '/fund/deposit' },
  { icon: '🔄', label: 'Chuyển quỹ', hint: 'Giữa 2 quỹ', to: '/fund/transfer' },
  { icon: '💼', label: 'Lương', hint: 'Ngày nhận, quỹ', to: '/fund/salary' },
  { icon: '📝', label: 'Lệnh chuyển', hint: 'Soạn sẵn', to: '/fund/orders' },
  { icon: '🚀', label: 'Thực thi', hint: 'Theo tháng', to: '/fund/execute' },
  { icon: '🔁', label: 'Lệnh hằng ngày', hint: 'Rút, nạp mỗi ngày', to: '/fund/daily' },
  { icon: '🗂️', label: 'Nhóm quỹ', hint: 'Tạo, sửa quỹ', to: '/fund/groups' },
  { icon: '⚙️', label: 'Cài đặt', hint: 'Tuỳ chỉnh', to: '/fund/settings' },
]

const GRID = 'grid grid-cols-3 gap-3'

export function FundHomePage() {
  const { loading, funds } = useFund()
  // Tổng số dư mặc định ẩn; chạm nút hình con mắt kế bên để xem / ẩn lại
  const [showTotal, setShowTotal] = useState(false)
  if (loading) return <FundHomePageSkeleton />

  // Quỹ đã chuyển đi không còn trong tài khoản nên không tính vào tổng
  const total = funds.reduce((s, f) => (f.transferred ? s : s + f.balance), 0)
  const withInterest = funds.filter((f) => f.interestRate > 0).length
  const transferred = funds.filter((f) => f.transferred).length

  return (
    <PageShell>
      <AppHeader title="Quản lý quỹ" />
      <GlassPanel>
        <p className={`${SIZE.subtitle} text-sm leading-5 text-white/70`}>Tổng số dư</p>
        <div className="flex h-10 items-center justify-between gap-2">
          <p className="min-w-0 truncate text-3xl leading-10 font-bold">{showTotal ? formatMoney(total) : '•••••• ₫'}</p>
          <button
            type="button"
            onClick={() => setShowTotal((v) => !v)}
            aria-label={showTotal ? 'Ẩn tổng số dư' : 'Hiện tổng số dư'}
            title={showTotal ? 'Ẩn tổng số dư' : 'Hiện tổng số dư'}
            className="flex h-9 w-9 shrink-0 items-center justify-center border border-white/20 bg-white/10 text-white/85 transition hover:bg-white/20 active:scale-95"
          >
            <EyeIcon open={showTotal} />
          </button>
        </div>
        <p className={`${SIZE.subtitle} truncate text-sm leading-5 text-white/60`}>
          {funds.length} nhóm quỹ{withInterest > 0 ? ` · ${withInterest} quỹ có lãi` : ''}
          {transferred > 0 ? ` · ${transferred} đã chuyển đi` : ''}
        </p>
      </GlassPanel>
      {/* Lưới 3 cột: mọi ô cùng kích thước và thẳng hàng */}
      <div className={GRID}>
        {FEATURES.map((f) => (
          <FeatureTile key={f.label} {...f} />
        ))}
      </div>
    </PageShell>
  )
}

function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {open ? (
        <>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : (
        <>
          <path d="M10.7 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a18.2 18.2 0 0 1-3.2 4.3" />
          <path d="M6.6 6.6C4 8.3 2 12 2 12s3.5 7 10 7c1.6 0 3.1-.4 4.4-1" />
          <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
          <path d="M3 3l18 18" />
        </>
      )}
    </svg>
  )
}

export function FundHomePageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton />
      <GlassPanel>
        <Skeleton className={`${SIZE.subtitle} w-24 rounded-md`} />
        <Skeleton className="h-10 w-48" />
        <Skeleton className={`${SIZE.subtitle} w-32 rounded-md`} />
      </GlassPanel>
      <div className={GRID}>
        {FEATURES.map((f) => (
          <FeatureTileSkeleton key={f.label} wide={f.wide} />
        ))}
      </div>
    </PageShell>
  )
}
