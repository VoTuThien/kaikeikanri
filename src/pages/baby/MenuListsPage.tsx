import { useState, type ReactNode } from 'react'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL } from '../../components/ui/listStyle'
import { Skeleton } from '../../components/ui/Skeleton'
import { ChildPicker, ChildPickerSkeleton } from './components'
import { useBaby } from './data/BabyContext'
import { dateLabel, menuHistory, useAllMenus, useDishLibrary } from './data/menu'

// 2 màn hình danh sách mở từ FAB ở Thực đơn ăn dặm, của CON ĐANG CHỌN (tính từ thực đơn mọi tháng, `menuHistory`; mới dùng gần nhất trước):
// - Món ăn (/baby/foods/dishes): mỗi món 1 thẻ (tên, lần ăn cuối, số ngày đã ăn); chạm thẻ để xem NGUYÊN LIỆU CỦA LẦN ĂN MỚI NHẤT.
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

function useHistory() {
  const { loading, child, actor } = useBaby()
  const all = useAllMenus(actor.uid, child?.id ?? null)
  const library = useDishLibrary(actor.uid)
  return { child, history: loading || !all || !library ? null : menuHistory(all, library) }
}

function Empty({ text }: { text: string }) {
  return <GlassPanel className="px-4 py-6 text-center text-sm text-white/70">{text}</GlassPanel>
}

export function DishesPage() {
  const { child, history } = useHistory()
  const [open, setOpen] = useState<string | null>(null)
  if (!history) return <MenuListSkeleton />
  const list = history.dishes
  return (
    <PageShell>
      <AppHeader title="Món ăn" subtitle={`${list.length} món · ${list.filter((d) => d.times > 0).length} món đã ăn`} backTo="/baby/foods" right={child ? <ChildPicker /> : undefined} />
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP}`}>
        {list.length === 0 && <Empty text="Chưa có món nào. Chạm ô Thực đơn của 1 ngày để nhập món ăn." />}
        {list.map((d) => (
          <FoldCard
            key={d.key}
            title={d.name}
            meta={d.lastDate ? `Ăn lần cuối ${dateLabel(d.lastDate)} · ${d.times} ngày` : 'Chưa ăn lần nào'}
            open={open === d.key}
            onToggle={() => setOpen((k) => (k === d.key ? null : d.key))}
          >
            <p className="text-xs leading-4 text-white/60">{d.lastDate ? `Nguyên liệu lần ăn mới nhất (${dateLabel(d.lastDate)})` : 'Nguyên liệu (món có sẵn, chưa ăn lần nào)'}</p>
            <Chips items={d.ingredients} empty="Chưa nhập nguyên liệu" />
          </FoldCard>
        ))}
      </ScrollArea>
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

export function MenuListSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle right={<ChildPickerSkeleton />} />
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
    </PageShell>
  )
}
