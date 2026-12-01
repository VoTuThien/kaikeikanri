import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ScrollArea } from '../../../components/PageShell'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { FAB_SPACE, Fab, FabGroup, FabLink, FabSkeleton } from '../../../components/ui/Fab'
import { useBaby } from '../data/BabyContext'
import { foldKey } from '../data/menu'
import { AGES, MEALS, ageLabel, deleteRecipe, longDate, mealLabel, useRecipePhotos, useRecipes, type Meal, type Recipe } from '../data/recipes'
import { CARD, Chip, INPUT, JIcon, JournalHeader, JournalShell, LightSkeleton, MUTED, Tag } from './journalUi'

// NHẬT KÝ CÔNG THỨC ăn dặm (/baby/recipes), giao diện kiểu Apple Journal (journalUi.tsx):
// - Danh sách: tiêu đề lớn + số công thức, ô tìm theo tên món (cả nguyên liệu, không phân biệt dấu), nút lọc mở khung lọc
//   Độ tuổi (6…11 tháng, 12 tháng+) và Bữa ăn; mỗi công thức 1 thẻ trắng bo tròn: ảnh bìa (nếu có), tên món, ngày tạo, nhãn tuổi / bữa.
//   Chạm thẻ → xem toàn bộ (/baby/recipes/:id). FAB [+] viết công thức mới (/baby/recipes/new).
// - Xem: ảnh lớn, tên, ngày, nhãn, nội dung, nguyên liệu (tên … định lượng), các bước, ghi chú. FAB [xoá] (hỏi lại) [sửa].

const BACK = '/baby'

export function RecipesPage() {
  const { loading, actor } = useBaby()
  const recipes = useRecipes(actor.uid)
  const [search, setSearch] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [age, setAge] = useState<number | null>(null)
  const [meal, setMeal] = useState<Meal | null>(null)
  if (loading || !recipes) return <RecipesPageSkeleton />

  const q = foldKey(search)
  const list = recipes.filter(
    (r) =>
      (!q || foldKey(r.title).includes(q) || r.ingredients.some((i) => foldKey(i.name).includes(q))) &&
      (age == null || r.age === age) &&
      (meal == null || r.meal === meal),
  )
  const filters = (age != null ? 1 : 0) + (meal != null ? 1 : 0)

  return (
    <JournalShell>
      <JournalHeader backTo={BACK} title="Nhật ký công thức" subtitle={`${recipes.length} công thức ăn dặm${list.length !== recipes.length ? ` · đang hiện ${list.length}` : ''}`} />
      <div className="flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Tìm theo tên món ăn</span>
          <JIcon name="search" className={`pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 ${MUTED}`} />
          <input type="search" autoComplete="off" placeholder="Tìm theo tên món ăn" value={search} onChange={(e) => setSearch(e.target.value)} className={`${INPUT} w-full pl-11`} />
        </label>
        <button
          type="button"
          aria-label="Lọc theo độ tuổi, bữa ăn"
          aria-expanded={filterOpen}
          onClick={() => setFilterOpen((o) => !o)}
          className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 transition active:scale-95 ${filterOpen || filters ? 'bg-violet-600 text-white ring-violet-600' : 'bg-white text-stone-700 ring-stone-200'}`}
        >
          <JIcon name="filter" className="h-5 w-5" />
          {filters > 0 && <span className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-[11px] font-bold text-white">{filters}</span>}
        </button>
      </div>

      {filterOpen && (
        <div className={`${CARD} space-y-3 p-4`}>
          <div className="space-y-2">
            <p className={`text-xs font-semibold tracking-wide uppercase ${MUTED}`}>Độ tuổi</p>
            <div className="flex flex-wrap gap-2">
              <Chip active={age == null} onClick={() => setAge(null)}>
                Tất cả
              </Chip>
              {AGES.map((a) => (
                <Chip key={a} active={age === a} onClick={() => setAge(age === a ? null : a)}>
                  {ageLabel(a)}
                </Chip>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <p className={`text-xs font-semibold tracking-wide uppercase ${MUTED}`}>Bữa ăn</p>
            <div className="flex flex-wrap gap-2">
              <Chip active={meal == null} onClick={() => setMeal(null)}>
                Tất cả
              </Chip>
              {MEALS.map((m) => (
                <Chip key={m.id} active={meal === m.id} onClick={() => setMeal(meal === m.id ? null : m.id)}>
                  {m.label}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      )}

      <ScrollArea className={`-mx-4 space-y-4 px-4 pt-1 ${FAB_SPACE}`}>
        {recipes.length === 0 && (
          <div className={`${CARD} flex flex-col items-center gap-2 px-6 py-10 text-center`}>
            <JIcon name="bowl" className="h-10 w-10 text-violet-500" />
            <p className="text-lg font-semibold">Chưa có công thức nào</p>
            <p className={`text-sm ${MUTED}`}>Bấm nút + để ghi lại công thức ăn dặm đầu tiên của bé.</p>
          </div>
        )}
        {recipes.length > 0 && list.length === 0 && <p className={`py-10 text-center text-sm ${MUTED}`}>Không có công thức nào khớp tìm kiếm / bộ lọc.</p>}
        {list.map((r) => (
          <RecipeCard key={r.id} recipe={r} />
        ))}
      </ScrollArea>
      <FabGroup>
        <FabLink to="/baby/recipes/new" icon="add" label="Viết công thức mới" />
      </FabGroup>
    </JournalShell>
  )
}

function RecipeCard({ recipe: r }: { recipe: Recipe }) {
  return (
    <Link to={`/baby/recipes/${r.id}`} className={`${CARD} block overflow-hidden transition active:scale-[0.99]`}>
      {r.cover && <img src={r.cover} alt="" className="block aspect-[16/10] w-full object-cover" />}
      <div className="space-y-1.5 px-4 py-3.5">
        <p className="line-clamp-2 text-lg leading-6 font-semibold">{r.title || 'Món chưa đặt tên'}</p>
        {r.body && <p className={`line-clamp-2 text-sm leading-5 ${MUTED}`}>{r.body}</p>}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className={`mr-1 text-xs ${MUTED}`}>{longDate(r.createdAt)}</span>
          {r.age != null && <Tag>{ageLabel(r.age)}</Tag>}
          {r.meal && <Tag>{mealLabel(r.meal)}</Tag>}
          {r.photoCount > 1 && <Tag>{r.photoCount} ảnh</Tag>}
        </div>
      </div>
    </Link>
  )
}

export function RecipesPageSkeleton() {
  return (
    <JournalShell>
      <header className="space-y-1">
        <LightSkeleton className="h-10 w-10 !rounded-full" />
        <LightSkeleton className="h-10 w-64" />
        <LightSkeleton className="h-5 w-40" />
      </header>
      <div className="flex gap-2">
        <LightSkeleton className="h-11 flex-1 !rounded-2xl" />
        <LightSkeleton className="h-11 w-11 !rounded-2xl" />
      </div>
      <ScrollArea className="-mx-4 space-y-4 !overflow-hidden px-4 pt-1">
        {[0, 1].map((i) => (
          <div key={i} className={`${CARD} overflow-hidden`}>
            <LightSkeleton className="aspect-[16/10] w-full !rounded-none" />
            <div className="space-y-2 px-4 py-3.5">
              <LightSkeleton className="h-6 w-48" />
              <LightSkeleton className="h-4 w-32" />
            </div>
          </div>
        ))}
      </ScrollArea>
      <FabSkeleton />
    </JournalShell>
  )
}

// ---- Xem 1 công thức ----
export function RecipeViewPage() {
  const { id } = useParams()
  const { loading, actor } = useBaby()
  const recipes = useRecipes(actor.uid)
  const media = useRecipePhotos(actor.uid, id ?? null)
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (loading || !recipes) return <RecipeViewSkeleton />
  const r = recipes.find((x) => x.id === id)
  if (!r) return <Navigate to="/baby/recipes" replace />

  async function remove() {
    setBusy(true)
    try {
      await deleteRecipe(r!.id, (media ?? []).map((p) => p.id!).filter(Boolean))
      navigate('/baby/recipes', { replace: true })
    } catch (err) {
      console.error(err)
      setError('Xoá công thức thất bại, vui lòng thử lại.')
      setBusy(false)
      setAsking(false)
    }
  }

  const photos = media?.length ? media.map((p) => p.data) : r.cover ? [r.cover] : []
  const ingredients = r.ingredients.filter((i) => i.name || i.amount)
  const steps = r.steps.filter((s) => s.trim())
  return (
    <JournalShell>
      <JournalHeader backTo="/baby/recipes" subtitle={undefined} right={<span className={`text-sm font-medium ${MUTED}`}>{longDate(r.createdAt)}</span>} />
      {error && <p className="rounded-2xl bg-rose-50 px-4 py-2 text-sm text-rose-700">{error}</p>}
      <ScrollArea className={`-mx-4 px-4 ${FAB_SPACE}`}>
        <article className="space-y-5 pb-2">
          {photos.length > 0 && (
            <div className={`grid gap-2 ${photos.length > 1 ? 'grid-cols-2' : ''}`}>
              {photos.map((p, i) => (
                <img key={i} src={p} alt={`Ảnh món ăn ${i + 1}`} className={`block w-full rounded-3xl object-cover ${photos.length > 1 && i === 0 ? 'col-span-2 aspect-[4/3]' : photos.length > 1 ? 'aspect-square' : 'aspect-[4/3]'}`} />
              ))}
              {!media && r.photoCount > 1 && <LightSkeleton className="col-span-2 h-24 !rounded-3xl" />}
            </div>
          )}
          <div className="space-y-2">
            <h1 className="text-[30px] leading-9 font-bold tracking-tight">{r.title || 'Món chưa đặt tên'}</h1>
            <div className="flex flex-wrap gap-1.5">
              {r.age != null && <Tag>{ageLabel(r.age)}</Tag>}
              {r.meal && <Tag>{mealLabel(r.meal)}</Tag>}
              {r.createdByName && <span className={`text-xs leading-6 ${MUTED}`}>· {r.createdByName} ghi</span>}
            </div>
          </div>
          {r.body && <p className="text-[17px] leading-7 whitespace-pre-wrap">{r.body}</p>}
          {ingredients.length > 0 && (
            <Section title="Nguyên liệu" icon="list">
              <ul className="divide-y divide-stone-100">
                {ingredients.map((i, k) => (
                  <li key={k} className="flex items-baseline gap-3 py-2">
                    <span className="min-w-0 flex-1 text-[16px]">{i.name}</span>
                    <span className={`shrink-0 text-sm font-medium ${MUTED}`}>{i.amount}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {steps.length > 0 && (
            <Section title="Cách chế biến" icon="steps">
              <ol className="space-y-3">
                {steps.map((s, k) => (
                  <li key={k} className="flex gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-bold text-violet-700">{k + 1}</span>
                    <span className="min-w-0 flex-1 pt-0.5 text-[16px] leading-6 whitespace-pre-wrap">{s}</span>
                  </li>
                ))}
              </ol>
            </Section>
          )}
          {r.note && (
            <Section title="Ghi chú" icon="note">
              <p className="text-[16px] leading-6 whitespace-pre-wrap">{r.note}</p>
            </Section>
          )}
        </article>
      </ScrollArea>
      <FabGroup>
        <Fab icon="delete" label="Xoá công thức" variant="danger" onClick={() => setAsking(true)} disabled={busy} />
        <FabLink to={`/baby/recipes/${r.id}/edit`} icon="edit" label="Sửa công thức" />
      </FabGroup>
      {asking && (
        <ConfirmDialog title="Xoá công thức?" confirmLabel="Xoá" danger loading={busy} onCancel={() => setAsking(false)} onConfirm={() => void remove()}>
          Xoá <b className="text-white">{r.title || 'công thức này'}</b> cùng mọi ảnh? Không khôi phục lại được.
        </ConfirmDialog>
      )}
    </JournalShell>
  )
}

function Section({ title, icon, children }: { title: string; icon: string; children: React.ReactNode }) {
  return (
    <section className={`${CARD} space-y-3 p-4`}>
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <JIcon name={icon} className="h-5 w-5 text-violet-600" />
        {title}
      </h2>
      {children}
    </section>
  )
}

export function RecipeViewSkeleton() {
  return (
    <JournalShell>
      <div className="flex h-10 items-center justify-between">
        <LightSkeleton className="h-10 w-10 !rounded-full" />
        <LightSkeleton className="h-5 w-32" />
      </div>
      <ScrollArea className="-mx-4 space-y-5 !overflow-hidden px-4">
        <LightSkeleton className="aspect-[4/3] w-full !rounded-3xl" />
        <LightSkeleton className="h-9 w-56" />
        <LightSkeleton className="h-24 w-full" />
      </ScrollArea>
      <FabSkeleton count={2} />
    </JournalShell>
  )
}
