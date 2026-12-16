import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ImagePicker } from './ImagePicker'
import { Skeleton } from './Skeleton'

// Nút nổi (Floating Action Button): tròn, góc phải dưới, chỉ có icon nét trắng đơn giản (quy ước trong CLAUDE.md).
// Không dùng icon 3D, không hiệu ứng khối nổi: chỉ có bóng đổ để nút nổi lên trên giao diện.

// Góc phải dưới của khung app (khung rộng tối đa 28rem ở giữa màn hình), chừa thanh home của iPhone
const POSITION = {
  right: 'max(1rem, calc((100vw - 28rem) / 2 + 1rem))',
  bottom: 'max(1.25rem, calc(env(safe-area-inset-bottom) + 0.75rem))',
}

// Nhóm FAB nằm ngay trên 1 khối cao `px` ở đáy trang (khối nằm sát lề dưới của PageShell, cách thêm 0.75rem)
export const raisedAbove = (px: number) => `calc(max(1rem, env(safe-area-inset-bottom)) + ${px}px + 0.75rem)`

// Kích thước nút; mọi FAB bằng nhau để xếp cạnh nhau thẳng hàng
const FAB_SIZE = 'h-14 w-14'

// Khoảng trống chừa ở cuối danh sách cuộn để mục cuối không bị FAB che
export const FAB_SPACE = 'pb-20'

// Icon nét trắng theo chức năng
export type FabIcon = 'add' | 'delete' | 'save' | 'edit' | 'cancel' | 'logout' | 'locate' | 'bell' | 'send' | 'copy' | 'undo' | 'redo' | 'filter' | 'upload' | 'water' | 'harvest' | 'coin' | 'menu' | 'help' | 'clock' | 'skip' | 'report' | 'calendar' | 'dish' | 'ingredient' | 'settings' | 'note' | 'scan' | 'sparkle' | 'repeat'

const ICON_PATHS: Record<FabIcon, string[]> = {
  add: ['M12 5v14', 'M5 12h14'],
  save: ['M5 12.5l4.5 4.5L19 7'],
  delete: ['M4 7h16', 'M9 7V4.5h6V7', 'M6 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5L18 7', 'M10 11v6', 'M14 11v6'],
  edit: ['M4 20h4L19 9l-4-4L4 16v4z', 'M13.5 6.5l4 4'],
  cancel: ['M6 6l12 12', 'M18 6L6 18'],
  logout: ['M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3', 'M10 17l5-5-5-5', 'M15 12H3'],
  // Tâm ngắm: cập nhật vị trí hiện tại
  locate: ['M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'M12 13.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z'],
  // Chuông: thông báo
  bell: ['M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z', 'M10 20.5a2 2 0 0 0 4 0'],
  // Máy bay giấy: gửi yêu cầu
  send: ['M21 3L10 14', 'M21 3l-7 18-4-7-7-4 18-7z'],
  // 2 tờ giấy chồng nhau: nhân bản (thêm hoạt động chồng lên thời gian của hoạt động hiện tại)
  copy: ['M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M5 15H4.5A1.5 1.5 0 0 1 3 13.5V4.5A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5'],
  // Mũi tên vòng sang trái / phải: hoàn tác / làm lại
  undo: ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['M15 14l5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  // Lọc: phễu
  filter: ['M4 5h16l-6 7.5V19l-4 2v-8.5L4 5z'],
  // Gộp / đưa lên: mũi tên đi lên khỏi khay
  upload: ['M12 15V4', 'M7.5 8.5 12 4l4.5 4.5', 'M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4'],
  // Giọt nước: tưới / chăm cây (game Vườn mây)
  water: ['M12 3s-6 6.5-6 11a6 6 0 0 0 12 0c0-4.5-6-11-6-11z'],
  // Giỏ: thu hoạch
  harvest: ['M3 10h18l-2 9.5a1 1 0 0 1-1 .8H6a1 1 0 0 1-1-.8z', 'M7 10l3-6', 'M17 10l-3-6', 'M12 13.5v4'],
  // 3 gạch: menu (gom các nút của HUD game)
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  // Dấu hỏi trong vòng tròn: quy tắc / tỉ lệ; đồng hồ: lịch sử
  help: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9.5 9.5a2.5 2.5 0 1 1 3.6 2.25c-.65.35-1.1.95-1.1 1.7v.55', 'M12 17h.01'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3.5 2.2'],
  // Tua nhanh (bỏ qua hiệu ứng / các món còn lại)
  skip: ['M4 6.5l7 5.5-7 5.5V6.5z', 'M12.5 6.5l7 5.5-7 5.5V6.5z'],
  // Đồng xu: bán
  // Tờ lịch: khung + 2 khoen + vạch ngang + các ô ngày
  calendar: ['M4.5 6.5h15v13.5h-15z', 'M8 4v4', 'M16 4v4', 'M4.5 10.5h15', 'M8.5 14h.01', 'M12 14h.01', 'M15.5 14h.01', 'M8.5 17h.01', 'M12 17h.01'],
  // Tờ giấy có các dòng kẻ (báo cáo / ghi chú)
  // Khung quét (4 góc) + 3 dòng chữ: đọc ảnh
  scan: ['M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8', 'M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8', 'M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16', 'M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16', 'M8 9h8', 'M8 12h8', 'M8 15h5'],
  // Tờ ghi chú gấp góc + 3 dòng: tạo ghi chú
  note: ['M5 3.5h10.5L19 7v13.5H5z', 'M15.5 3.5V7H19', 'M8.5 11h7', 'M8.5 14.5h7', 'M8.5 18h4'],
  // Bánh răng: cài đặt (8 răng quanh vòng tròn + lỗ giữa)
  settings: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    // 8 răng đối xứng quanh đúng tâm (12, 12), cùng tâm với lỗ giữa
    'M9.93 5.31 L10.21 3.18 L13.79 3.18 L14.07 5.31 L15.27 5.81 L16.97 4.50 L19.50 7.03 L18.19 8.73 L18.69 9.93 L20.82 10.21 L20.82 13.79 L18.69 14.07 L18.19 15.27 L19.50 16.97 L16.97 19.50 L15.27 18.19 L14.07 18.69 L13.79 20.82 L10.21 20.82 L9.93 18.69 L8.73 18.19 L7.03 19.50 L4.50 16.97 L5.81 15.27 L5.31 14.07 L3.18 13.79 L3.18 10.21 L5.31 9.93 L5.81 8.73 L4.50 7.03 L7.03 4.50 L8.73 5.81z',
  ],
  // Bát có hơi nóng: danh sách món ăn
  dish: ['M3.5 12h17a8.5 8.5 0 0 1-17 0z', 'M8 21h8', 'M9 8.5c0-1.2 1-1.3 1-2.5s-1-1.3-1-2.5', 'M14 8.5c0-1.2 1-1.3 1-2.5s-1-1.3-1-2.5'],
  // Củ cà rốt có lá: danh sách nguyên liệu
  ingredient: ['M7.5 9.5l7 7-9.2 4.1a1 1 0 0 1-1.4-1.3z', 'M7.5 9.5a3.5 3.5 0 0 1 7 7', 'M9 14l-1.5 1.5', 'M14 7.5c.5-2 2-3.5 4.5-4', 'M15 9c2-.3 3.8.2 5 1.8', 'M13.5 6.5c-.5-1.5-.3-3 .7-4'],
  // Ngôi sao lấp lánh: trợ lý AI (trích xuất nguyên liệu...)
  sparkle: ['M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z', 'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z'],
  // Mũi tên lặp vòng: chạy lệnh hằng ngày
  repeat: ['M17 2.5l3 3-3 3', 'M4 11V9a3.5 3.5 0 0 1 3.5-3.5H20', 'M7 21.5l-3-3 3-3', 'M20 13v2a3.5 3.5 0 0 1-3.5 3.5H4'],
  report: ['M6 3h8.5L18 6.5V21H6z', 'M9 10h6', 'M9 13.5h6', 'M9 17h4'],
  coin: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7.5v9', 'M14.5 9.5c-.4-.9-1.3-1.5-2.5-1.5-1.4 0-2.5.8-2.5 2s1.1 1.6 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2c-1.2 0-2.1-.6-2.5-1.5'],
}

// Icon nét trắng đơn giản: dùng trên FAB và cho các nút hiện ra khi trượt thẻ (không dùng icon 3D, xem CLAUDE.md)
export function LineIcon({ icon, className = 'h-7 w-7' }: { icon: FabIcon; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="#ffffff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICON_PATHS[icon].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

// primary: chức năng chính (tím); secondary: chức năng phụ (xanh dương); danger: xoá; gray: CHỈ dùng cho nút đăng xuất
type Variant = 'primary' | 'secondary' | 'danger' | 'gray'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-gradient-to-br from-fuchsia-500/80 to-indigo-500/80 shadow-fuchsia-900/50',
  secondary: 'bg-gradient-to-br from-sky-400/75 to-blue-600/80 shadow-blue-900/50',
  danger: 'bg-gradient-to-br from-rose-400/80 to-rose-600/85 shadow-rose-900/50',
  gray: 'bg-gradient-to-br from-slate-400/60 to-slate-600/70 shadow-black/40',
}

// Kính: nền gradient bán trong suốt + làm mờ phía sau + viền mảnh sáng + vệt sáng mép trên
const BASE = `${FAB_SIZE} flex shrink-0 items-center justify-center rounded-full border border-white/30 shadow-lg inset-shadow-[0_1px_0_rgba(255,255,255,0.45)] backdrop-blur-xl transition hover:brightness-110 active:scale-90 disabled:opacity-60`

// Nhóm FAB: nhiều nút thì xếp HÀNG NGANG, nút chính đặt cuối (nằm sát góc phải).
// `bottom`: đặt nhóm cao hơn góc dưới (vd nằm ngay trên khay thẻ của Time line để không che khay), dùng `raisedAbove`.
export function FabGroup({ children, bottom }: { children: ReactNode; bottom?: string }) {
  return (
    <div className="fixed z-40 flex flex-row items-center gap-3" style={bottom ? { ...POSITION, bottom } : POSITION}>
      {children}
    </div>
  )
}

interface FabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: FabIcon
  label: string // không hiện chữ, dùng cho trình đọc màn hình và chú thích khi giữ chuột
  variant?: Variant
  loading?: boolean
  dirty?: boolean // có thông tin thay đổi chưa lưu: chấm đỏ ở góc phải trên (dùng cho nút lưu)
}

// Chấm đỏ "chưa lưu" ở góc phải trên của nút lưu
export const DIRTY_DOT = 'pointer-events-none absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full border-2 border-white bg-rose-500 shadow-md shadow-black/40'

export function Fab({ icon, label, variant = 'primary', loading, dirty, disabled, className = '', ...rest }: FabProps) {
  return (
    <button
      data-round
      aria-label={dirty ? `${label} (có thông tin chưa lưu)` : label}
      title={label}
      className={`${BASE} ${VARIANTS[variant]} relative ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <LineIcon icon={icon} />}
      {dirty && !loading && <span className={DIRTY_DOT} />}
    </button>
  )
}

// FAB chọn / chụp ảnh: ô chọn tệp gốc trong suốt phủ lên nút (ImagePicker, quy ước mục 19), không gọi input.click()
export function FabImage({ icon, label, variant = 'primary', loading, onFile }: { icon: FabIcon; label: string; variant?: Variant; loading?: boolean; onFile: (file: File) => void }) {
  return (
    <ImagePicker
      round
      label={label}
      disabled={loading}
      className={`${BASE} ${VARIANTS[variant]} ${loading ? 'opacity-60' : ''}`}
      onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) onFile(file)
      }}
    >
      {loading ? <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <LineIcon icon={icon} />}
    </ImagePicker>
  )
}

export function FabLink({ to, icon, label, variant = 'primary', badge = 0 }: { to: string; icon: FabIcon; label: string; variant?: Variant; badge?: number }) {
  return (
    <Link data-round to={to} aria-label={badge ? `${label} (${badge})` : label} title={label} className={`${BASE} ${VARIANTS[variant]} relative`}>
      <LineIcon icon={icon} />
      {/* Số đếm (vd số yêu cầu chưa xử lý) ở góc trên phải */}
      {badge > 0 && (
        <span className="absolute -top-1 -right-1 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-indigo-950 bg-rose-500 px-1 text-xs leading-none font-bold text-white">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </Link>
  )
}

// Nhóm FAB cho màn hình form Tạo / Sửa (xếp ngang, nút chính bên phải):
// - Tạo mới: chỉ có nút lưu
// - Sửa: [xoá] [lưu]. Bấm xoá thì đổi thành [huỷ] [xoá] (bấm xoá lần nữa mới xoá thật)
// Nút lưu nằm ngoài <form> nên gắn vào form bằng thuộc tính `form={formId}`.
export function SaveDeleteFabs({
  formId,
  canDelete,
  confirming,
  saving,
  deleting,
  saveLabel,
  deleteLabel,
  onAskDelete,
  onCancelDelete,
  onDelete,
  dirty,
}: {
  formId: string
  canDelete: boolean
  confirming: boolean
  saving: boolean
  deleting: boolean
  saveLabel: string
  deleteLabel: string
  onAskDelete: () => void
  onCancelDelete: () => void
  onDelete: () => void
  dirty?: boolean // có thông tin chưa lưu: chấm đỏ trên nút lưu
}) {
  return (
    <FabGroup>
      {canDelete && confirming && <Fab icon="cancel" label="Huỷ xoá" variant="secondary" onClick={onCancelDelete} />}
      {canDelete && (
        <Fab
          icon="delete"
          label={confirming ? `${deleteLabel} (xác nhận)` : deleteLabel}
          variant="danger"
          loading={deleting}
          onClick={confirming ? onDelete : onAskDelete}
          className={confirming ? 'ring-4 ring-rose-300/60' : ''}
        />
      )}
      {!confirming && <Fab type="submit" form={formId} icon="save" label={saveLabel} loading={saving} dirty={dirty} />}
    </FabGroup>
  )
}

// Skeleton của nhóm FAB: cùng vị trí, cùng số nút
export function FabSkeleton({ count = 1, bottom }: { count?: number; bottom?: string }) {
  return (
    <FabGroup bottom={bottom}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} round className={`${FAB_SIZE} rounded-full`} />
      ))}
    </FabGroup>
  )
}
