import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { FAB_SPACE, FabGroup, FabLink, FabSkeleton } from '../../components/ui/Fab'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { TextField } from '../../components/ui/TextField'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL } from '../../components/ui/listStyle'
import { Skeleton } from '../../components/ui/Skeleton'
import { ChildPicker, ChildPickerSkeleton } from './components'
import { useBaby } from './data/BabyContext'
import { dateLabel, foldKey, menuHistory, saveDishLib, useAllMenus, useDishLibrary, type DishInfo } from './data/menu'

// 2 màn hình danh sách mở từ FAB ở Thực đơn ăn dặm, của CON ĐANG CHỌN (tính từ thực đơn mọi tháng, `menuHistory`; mới dùng gần nhất trước):
// - Món ăn (/baby/foods/dishes) = KHO MÓN ĂN: mỗi món 1 thẻ (tên, lần ăn cuối, số ngày đã ăn); chạm thẻ để xem nguyên liệu + 2 nút [Sửa] [Xoá].
//   Ô tìm kiếm ở trên (không phân biệt dấu / hoa thường, tìm cả theo nguyên liệu); FAB [+] thêm món (`DishFormPage`).
//   Xoá: hỏi lại bằng hộp thoại rồi mới xoá ĐÚNG món đó khỏi kho (`saveDishLib`); thực đơn các ngày đã lập giữ nguyên.
// - Nguyên liệu (/baby/foods/ingredients): mỗi nguyên liệu 1 thẻ (tên, lần chế biến cuối, số lần); chạm để xem các MÓN đã dùng nó
//   và các nguyên liệu ĐÃ DÙNG CHUNG (hay dùng chung nhất trước).
// Đây cũng là nguồn gợi ý khi nhập ở màn hình Thực đơn của 1 ngày.

const CARD_HEAD = 'flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left'
const CHIP = 'border border-white/20 bg-white/10 px-2.5 py-1 text-sm leading-5'

function Chips({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-white/50">{empty}</p>
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((t) => (
        <span key={t} className={CHIP}>
          {t}
        </span>
      ))}
    </div>
  )
}

// Thẻ mở / đóng: dòng đầu luôn hiện, chạm để xem chi tiết bên dưới
function FoldCard({ title, meta, open, onToggle, children }: { title: string; meta: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className={LIST_CARD}>
      <button type="button" aria-expanded={open} className={CARD_HEAD} onClick={onToggle}>
        <span className="min-w-0 flex-1">
          <span className="block text-base leading-6 font-semibold break-words">{title}</span>
          <span className="block text-xs leading-4 text-white/60">{meta}</span>
        </span>
        <span className={`shrink-0 text-lg text-white/60 transition ${open ? 'rotate-90' : ''}`}>›</span>
      </button>
      {open && <div className="space-y-2 border-t border-white/15 px-4 py-3">{children}</div>}
    </div>
  )
}

export function useHistory() {
  const { loading, child, actor } = useBaby()
  const all = useAllMenus(actor.uid, child?.id ?? null)
  const library = useDishLibrary(actor.uid)
  return { child, actor, history: loading || !all || !library ? null : menuHistory(all, library) }
}

// Kho món ăn để ghi lại (từ danh sách đang hiện, bỏ số liệu ăn)
export const libFrom = (list: DishInfo[]) => list.map((d) => ({ name: d.name, ingredients: d.ingredients }))

function Empty({ text }: { text: string }) {
  return <GlassPanel className="px-4 py-6 text-center text-sm text-white/70">{text}</GlassPanel>
}

export function DishesPage() {
  const { child, actor, history } = useHistory()
  const navigate = useNavigate()
  const [open, setOpen] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [removing, setRemoving] = useState<DishInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  if (!history) return <MenuListSkeleton search fabs={1} />
  const all = history.dishes
  const q = foldKey(search)
  const list = q ? all.filter((d) => foldKey(d.name).includes(q) || d.ingredients.some((i) => foldKey(i).includes(q))) : all

  async function remove() {
    if (!removing) return
    setBusy(true)
    setError('')
    try {
      await saveDishLib(libFrom(all.filter((d) => d.key !== removing.key)), actor)
      setNotice(`Đã xoá món "${removing.name}" khỏi kho.`)
      setOpen(null)
      setRemoving(null)
    } catch (err) {
      console.error(err)
      setError('Xoá món thất bại, vui lòng thử lại.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageShell>
      <AppHeader title="Món ăn" subtitle={`${all.length} món · ${all.filter((d) => d.times > 0).length} món đã ăn`} backTo="/baby/foods" right={child ? <ChildPicker /> : undefined} />
      <TextField id="dish-search" label="Tìm món ăn" hideLabel type="search" placeholder="Tìm món hoặc nguyên liệu" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} />
      {error && <Alert type="error">{error}</Alert>}
      {notice && !error && <Alert type="success">{notice}</Alert>}
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} ${FAB_SPACE}`}>
        {all.length === 0 && <Empty text="Chưa có món nào. Bấm + để thêm món vào kho." />}
        {all.length > 0 && list.length === 0 && <Empty text={`Không có món nào khớp "${search.trim()}".`} />}
        {list.map((d) => (
          <FoldCard
            key={d.key}
            title={d.name}
            meta={d.lastDate ? `Ăn lần cuối ${dateLabel(d.lastDate)} · ${d.times} ngày` : 'Chưa ăn lần nào'}
            open={open === d.key}
            onToggle={() => setOpen((k) => (k === d.key ? null : d.key))}
          >
            <p className="text-xs leading-4 text-white/60">Nguyên liệu</p>
            <Chips items={d.ingredients} empty="Chưa nhập nguyên liệu" />
            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button variant="secondary" onClick={() => navigate(`/baby/foods/dishes/edit?name=${encodeURIComponent(d.name)}`)}>
                Sửa
              </Button>
              <Button variant="danger" onClick={() => setRemoving(d)}>
                Xoá
              </Button>
            </div>
          </FoldCard>
        ))}
      </ScrollArea>
      <FabGroup>
        <FabLink to="/baby/foods/dishes/new" icon="add" label="Thêm món vào kho" />
      </FabGroup>
      {removing && (
        <ConfirmDialog title="Xoá món ăn?" confirmLabel="Xoá" danger loading={busy} onCancel={() => setRemoving(null)} onConfirm={() => void remove()}>
          Xoá món <b className="text-white">{removing.name}</b> khỏi kho món ăn? Thực đơn các ngày đã lập vẫn giữ nguyên.
        </ConfirmDialog>
      )}
    </PageShell>
  )
}

export function IngredientsPage() {
  const { child, history } = useHistory()
  const [open, setOpen] = useState<string | null>(null)
  if (!history) return <MenuListSkeleton />
  const list = history.ingredients
  return (
    <PageShell>
      <AppHeader title="Nguyên liệu" subtitle={`${list.length} nguyên liệu · ${list.filter((i) => i.times > 0).length} đã chế biến`} backTo="/baby/foods" right={child ? <ChildPicker /> : undefined} />
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP}`}>
        {list.length === 0 && <Empty text="Chưa có nguyên liệu nào. Nhập nguyên liệu cho các món ở màn hình Thực đơn của 1 ngày." />}
        {list.map((ing) => (
          <FoldCard
            key={ing.key}
            title={ing.name}
            meta={ing.lastDate ? `Chế biến lần cuối ${dateLabel(ing.lastDate)} · ${ing.times} lần` : 'Chưa chế biến lần nào'}
            open={open === ing.key}
            onToggle={() => setOpen((k) => (k === ing.key ? null : ing.key))}
          >
            <p className="text-xs leading-4 text-white/60">Dùng trong các món</p>
            <Chips items={ing.dishes} empty="Chưa có" />
            <p className="pt-1 text-xs leading-4 text-white/60">Dùng chung với</p>
            <Chips items={ing.withOthers} empty="Chưa dùng chung với nguyên liệu nào" />
          </FoldCard>
        ))}
      </ScrollArea>
    </PageShell>
  )
}

export function MenuListSkeleton({ search, fabs = 0 }: { search?: boolean; fabs?: number }) {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle right={<ChildPickerSkeleton />} />
      {search && <Skeleton className="h-12 w-full" />}
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} !overflow-hidden`}>
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className={`${LIST_CARD} ${CARD_HEAD}`}>
            <span className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-5 w-40 rounded-md" />
              <Skeleton className="h-3 w-32 rounded-md" />
            </span>
          </div>
        ))}
      </ScrollArea>
      {fabs > 0 && <FabSkeleton count={fabs} />}
    </PageShell>
  )
}
