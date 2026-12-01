import { useEffect, useRef, useState, type ChangeEvent, type TextareaHTMLAttributes } from 'react'
import { flushSync } from 'react-dom'
import { Navigate, useParams } from 'react-router-dom'
import { ScrollArea } from '../../../components/PageShell'
import { Fab } from '../../../components/ui/Fab'
import { ImagePicker } from '../../../components/ui/ImagePicker'
import { useUnsavedChanges } from '../../../components/UnsavedGuard'
import { shrinkImage } from '../../../lib/image'
import { useBaby } from '../data/BabyContext'
import { AGES, MAX_PHOTOS, MEALS, ageLabel, longDate, saveRecipe, useRecipePhotos, useRecipes, type Meal, type Recipe, type RecipePhoto } from '../data/recipes'
import { CARD, Chip, INPUT, JIcon, JournalHeader, JournalShell, LightSkeleton, MUTED } from './journalUi'

// Viết / sửa 1 công thức (/baby/recipes/new, /baby/recipes/:id/edit), kiểu màn hình viết nhật ký của Apple Journal:
// ngày ở trên, ảnh món ăn, TÊN MÓN chữ lớn, NỘI DUNG viết tự do (ô tự cao theo chữ), rồi các thẻ Độ tuổi + Bữa ăn (chạm chọn, chạm lại để bỏ),
// Nguyên liệu (tên + định lượng; Enter ở ô định lượng thêm dòng mới), Cách chế biến (từng bước đánh số), Ghi chú.
// KHÔNG trường nào bắt buộc (chỉ cần có ít nhất 1 thứ). Thanh công cụ ở đáy: [ảnh từ thư viện] [chụp ảnh] [+ thêm mục] … [lưu].
// Ảnh thu nhỏ ≤ 900px (`shrinkImage`), tối đa `MAX_PHOTOS`, mỗi ảnh 1 tài liệu Firestore (data/recipes.ts). Ảnh bìa (ảnh đầu, 480px) lưu kèm công thức cho danh sách.
// Có thay đổi chưa lưu thì rời màn hình sẽ hỏi (quy ước mục 20).


interface IngRow {
  key: string
  name: string
  amount: string
}
interface StepRow {
  key: string
  text: string
}
let seq = 0
const key = () => `k${++seq}`

export function RecipeFormPage() {
  const { id } = useParams()
  const { loading, actor } = useBaby()
  const recipes = useRecipes(actor.uid)
  const photos = useRecipePhotos(actor.uid, id ?? null)
  if (loading || !recipes || (id && !photos)) return <RecipeFormSkeleton />
  const recipe = id ? recipes.find((r) => r.id === id) : undefined
  if (id && !recipe) return <Navigate to="/baby/recipes" replace />
  return <RecipeForm key={id ?? 'new'} recipe={recipe} initialPhotos={photos ?? []} actor={actor} />
}

function RecipeForm({ recipe, initialPhotos, actor }: { recipe?: Recipe; initialPhotos: RecipePhoto[]; actor: { uid: string; name: string } }) {
  const [title, setTitle] = useState(recipe?.title ?? '')
  const [body, setBody] = useState(recipe?.body ?? '')
  const [age, setAge] = useState<number | null>(recipe?.age ?? null)
  const [meal, setMeal] = useState<Meal | null>(recipe?.meal ?? null)
  const [ings, setIngs] = useState<IngRow[]>(() => (recipe?.ingredients.length ? recipe.ingredients.map((i) => ({ key: key(), ...i })) : [{ key: key(), name: '', amount: '' }]))
  const [steps, setSteps] = useState<StepRow[]>(() => (recipe?.steps.length ? recipe.steps.map((text) => ({ key: key(), text })) : [{ key: key(), text: '' }]))
  const [note, setNote] = useState(recipe?.note ?? '')
  const [photos, setPhotos] = useState<RecipePhoto[]>(initialPhotos)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [working, setWorking] = useState(false) // đang xử lý ảnh
  const [error, setError] = useState('')
  const [menu, setMenu] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const backTo = recipe ? `/baby/recipes/${recipe.id}` : '/baby/recipes'

  const leave = useUnsavedChanges(touched && !saving, () => void save())
  const touch = () => {
    setTouched(true)
    setError('')
  }

  // ---- Ảnh ----
  async function addPhotos(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    if (!files.length) return
    const room = MAX_PHOTOS - photos.length
    if (room <= 0) return setError(`Mỗi công thức tối đa ${MAX_PHOTOS} ảnh.`)
    setWorking(true)
    try {
      const out: RecipePhoto[] = []
      for (const f of files.slice(0, room)) out.push({ id: null, data: await shrinkImage(f) })
      if (files.length > room) setError(`Mỗi công thức tối đa ${MAX_PHOTOS} ảnh, đã thêm ${out.length} ảnh.`)
      if (out.length) {
        setPhotos((p) => [...p, ...out])
        setTouched(true)
      }
    } catch (err) {
      console.error(err)
      setError('Không đọc được ảnh, vui lòng thử ảnh khác.')
    } finally {
      setWorking(false)
    }
  }

  // ---- Thêm mục ----
  function addIngredient() {
    const row = { key: key(), name: '', amount: '' }
    flushSync(() => setIngs((l) => [...l, row]))
    document.getElementById(`ing-${row.key}`)?.focus()
    touch()
  }
  function addStep() {
    const row = { key: key(), text: '' }
    flushSync(() => setSteps((l) => [...l, row]))
    document.getElementById(`step-${row.key}`)?.focus()
    touch()
  }

  // ---- Lưu ----
  async function save() {
    setError('')
    const ingredients = ings.map((i) => ({ name: i.name.trim(), amount: i.amount.trim() })).filter((i) => i.name || i.amount)
    const stepList = steps.map((s) => s.text.trim()).filter(Boolean)
    const input = { title: title.trim(), body: body.trim(), ingredients, steps: stepList, age, meal, note: note.trim() }
    const empty = !input.title && !input.body && !ingredients.length && !stepList.length && !input.note && !photos.length
    if (empty) return setError('Hãy nhập ít nhất tên món, nội dung hoặc 1 ảnh để lưu công thức.')
    setSaving(true)
    try {
      const cover = photos.length ? await shrinkImage(photos[0].data, 480, 0.7) : null
      const kept = new Set(photos.map((p) => p.id))
      const removed = initialPhotos.filter((p) => p.id && !kept.has(p.id)).map((p) => p.id!)
      const id = await saveRecipe(recipe?.id ?? null, input, photos, removed, cover, actor)
      leave(`/baby/recipes/${id}`, { replace: true })
    } catch (err) {
      console.error(err)
      setError('Lưu công thức thất bại, vui lòng thử lại.')
      setSaving(false)
    }
  }

  const date = recipe?.createdAt ?? new Date()
  return (
    <JournalShell>
      <JournalHeader backTo={backTo} right={<span className={`text-sm font-medium ${MUTED}`}>{longDate(date)}</span>} />
      {error && <p className="rounded-2xl bg-rose-50 px-4 py-2 text-sm leading-5 text-rose-700">{error}</p>}

      <ScrollArea className="-mx-4 px-4">
        <div className="space-y-5 pb-4" onPointerDown={() => menu && setMenu(false)}>
          {(photos.length > 0 || working) && (
            <div className={`grid gap-2 ${photos.length + (working ? 1 : 0) > 1 ? 'grid-cols-2' : ''}`}>
              {photos.map((p, i) => (
                <div key={p.id ?? `new-${i}`} className={`relative ${i === 0 && photos.length > 1 ? 'col-span-2' : ''}`}>
                  <img src={p.data} alt={`Ảnh món ăn ${i + 1}`} className={`block w-full rounded-3xl object-cover ${i === 0 ? 'aspect-[4/3]' : 'aspect-square'}`} />
                  <button
                    type="button"
                    aria-label={`Bỏ ảnh ${i + 1}`}
                    onClick={() => {
                      setPhotos((l) => l.filter((_, k) => k !== i))
                      touch()
                    }}
                    className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur active:scale-95"
                  >
                    <JIcon name="close" className="h-4 w-4" />
                  </button>
                  {i === 0 && photos.length > 1 && <span className="absolute bottom-2 left-2 rounded-full bg-black/45 px-2.5 py-0.5 text-xs text-white">Ảnh bìa</span>}
                </div>
              ))}
              {working && <LightSkeleton className="aspect-square w-full !rounded-3xl" />}
            </div>
          )}

          <div className="space-y-1">
            <input
              aria-label="Tên món ăn"
              placeholder="Tên món ăn"
              value={title}
              maxLength={120}
              onChange={(e) => {
                setTitle(e.target.value)
                touch()
              }}
              className="w-full bg-transparent text-[28px] leading-9 font-bold tracking-tight text-stone-900 placeholder-stone-300 outline-none"
            />
            <AutoText
              aria-label="Nội dung"
              placeholder="Bắt đầu viết… (món này nấu thế nào, bé ăn ra sao)"
              value={body}
              onChange={(e) => {
                setBody(e.target.value)
                touch()
              }}
              className="text-[17px] leading-7"
            />
          </div>

          <section className={`${CARD} space-y-4 p-4`}>
            <div className="space-y-2">
              <p className={`text-xs font-semibold tracking-wide uppercase ${MUTED}`}>Độ tuổi phù hợp</p>
              <div className="flex flex-wrap gap-2">
                {AGES.map((a) => (
                  <Chip
                    key={a}
                    active={age === a}
                    onClick={() => {
                      setAge(age === a ? null : a)
                      touch()
                    }}
                  >
                    {ageLabel(a)}
                  </Chip>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <p className={`text-xs font-semibold tracking-wide uppercase ${MUTED}`}>Bữa ăn</p>
              <div className="grid grid-cols-4 gap-2">
                {MEALS.map((m) => (
                  <Chip
                    key={m.id}
                    active={meal === m.id}
                    className="!px-1"
                    onClick={() => {
                      setMeal(meal === m.id ? null : m.id)
                      touch()
                    }}
                  >
                    {m.label}
                  </Chip>
                ))}
              </div>
            </div>
          </section>

          <section className={`${CARD} space-y-3 p-4`}>
            <SectionTitle icon="list" title="Nguyên liệu" />
            {ings.map((row, i) => (
              <div key={row.key} className="flex items-center gap-2">
                <input
                  id={`ing-${row.key}`}
                  aria-label={`Tên nguyên liệu ${i + 1}`}
                  placeholder="Tên nguyên liệu"
                  value={row.name}
                  autoComplete="off"
                  enterKeyHint="next"
                  onChange={(e) => {
                    setIngs((l) => l.map((x) => (x.key === row.key ? { ...x, name: e.target.value } : x)))
                    touch()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      document.getElementById(`amt-${row.key}`)?.focus()
                    }
                  }}
                  className={`${INPUT} min-w-0 flex-1`}
                />
                <input
                  id={`amt-${row.key}`}
                  aria-label={`Định lượng nguyên liệu ${i + 1}`}
                  placeholder="Định lượng"
                  value={row.amount}
                  autoComplete="off"
                  enterKeyHint="next"
                  onChange={(e) => {
                    setIngs((l) => l.map((x) => (x.key === row.key ? { ...x, amount: e.target.value } : x)))
                    touch()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (i === ings.length - 1 && (row.name.trim() || row.amount.trim())) addIngredient()
                      else document.getElementById(`ing-${ings[i + 1]?.key}`)?.focus()
                    }
                  }}
                  className={`${INPUT} w-28 shrink-0`}
                />
                <RemoveButton
                  label={`Bỏ nguyên liệu ${i + 1}`}
                  onClick={() => {
                    setIngs((l) => (l.length > 1 ? l.filter((x) => x.key !== row.key) : [{ key: key(), name: '', amount: '' }]))
                    touch()
                  }}
                />
              </div>
            ))}
            <AddButton onClick={addIngredient}>Thêm nguyên liệu</AddButton>
          </section>

          <section className={`${CARD} space-y-3 p-4`}>
            <SectionTitle icon="steps" title="Cách chế biến" />
            {steps.map((row, i) => (
              <div key={row.key} className="flex items-start gap-2">
                <span className="mt-2.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-bold text-violet-700">{i + 1}</span>
                <AutoText
                  id={`step-${row.key}`}
                  aria-label={`Bước ${i + 1}`}
                  placeholder={`Bước ${i + 1}`}
                  value={row.text}
                  onChange={(e) => {
                    setSteps((l) => l.map((x) => (x.key === row.key ? { ...x, text: e.target.value } : x)))
                    touch()
                  }}
                  className="min-h-11 rounded-2xl bg-stone-50 px-3.5 py-2.5 text-base leading-6 ring-1 ring-stone-200 focus:ring-2 focus:ring-violet-400"
                />
                <RemoveButton
                  label={`Bỏ bước ${i + 1}`}
                  onClick={() => {
                    setSteps((l) => (l.length > 1 ? l.filter((x) => x.key !== row.key) : [{ key: key(), text: '' }]))
                    touch()
                  }}
                />
              </div>
            ))}
            <AddButton onClick={addStep}>Thêm bước</AddButton>
          </section>

          <section className={`${CARD} space-y-3 p-4`}>
            <SectionTitle icon="note" title="Ghi chú" />
            <AutoText
              ref={noteRef}
              aria-label="Ghi chú"
              placeholder="Lưu ý khi chế biến và cho bé ăn (dị ứng, độ thô, bé thích / không thích…)"
              value={note}
              onChange={(e) => {
                setNote(e.target.value)
                touch()
              }}
              className="text-base leading-6"
            />
          </section>

          <p className={`text-center text-xs ${MUTED}`}>
            {photos.length}/{MAX_PHOTOS} ảnh
          </p>
        </div>
      </ScrollArea>

      {/* Thanh công cụ kiểu Apple Journal + nút lưu */}
      <div className="relative flex items-center gap-3">
        {menu && (
          <div className={`${CARD} absolute bottom-full left-0 mb-2 w-60 overflow-hidden py-1`}>
            {[
              { icon: 'list', label: 'Thêm nguyên liệu', run: addIngredient },
              { icon: 'steps', label: 'Thêm bước chế biến', run: addStep },
              { icon: 'note', label: 'Viết ghi chú', run: () => noteRef.current?.focus() },
            ].map((m) => (
              <button
                key={m.label}
                type="button"
                className="flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] active:bg-stone-100"
                onClick={() => {
                  setMenu(false)
                  m.run()
                }}
              >
                <JIcon name={m.icon} className="h-5 w-5 text-violet-600" />
                {m.label}
              </button>
            ))}
          </div>
        )}
        <div className={`${CARD} flex h-14 min-w-0 flex-1 items-center justify-around px-1`}>
          <ImagePicker label="Thêm ảnh từ thư viện" multiple disabled={working || saving} onChange={(e) => void addPhotos(e)} className="flex h-12 w-12 items-center justify-center rounded-full text-violet-600">
            <JIcon name="photo" />
          </ImagePicker>
          <ImagePicker label="Chụp ảnh" capture="environment" disabled={working || saving} onChange={(e) => void addPhotos(e)} className="flex h-12 w-12 items-center justify-center rounded-full text-violet-600">
            <JIcon name="camera" />
          </ImagePicker>
          <button
            type="button"
            aria-label="Thêm mục"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
            className={`flex h-12 w-12 items-center justify-center rounded-full transition active:scale-95 ${menu ? 'bg-violet-100 text-violet-700' : 'text-violet-600'}`}
          >
            <JIcon name="plus" />
          </button>
        </div>
        <Fab icon="save" label="Lưu công thức" loading={saving} disabled={working} dirty={touched} onClick={() => void save()} />
      </div>
    </JournalShell>
  )
}

function SectionTitle({ icon, title }: { icon: string; title: string }) {
  return (
    <h2 className="flex items-center gap-2 text-base font-semibold">
      <JIcon name={icon} className="h-5 w-5 text-violet-600" />
      {title}
    </h2>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className={`flex h-11 w-9 shrink-0 items-center justify-center ${MUTED} active:scale-95`}>
      <JIcon name="close" className="h-4 w-4" />
    </button>
  )
}

function AddButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className="flex h-10 items-center gap-2 text-[15px] font-medium text-violet-600 active:opacity-70">
      <JIcon name="plus" className="h-5 w-5" />
      {children}
    </button>
  )
}

// Ô viết nhiều dòng tự cao theo nội dung (không có thanh cuộn riêng), nền trong suốt như trang nhật ký
function AutoText({ className = '', value, ref, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: React.Ref<HTMLTextAreaElement> }) {
  const inner = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = inner.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return (
    <textarea
      ref={(el) => {
        inner.current = el
        if (typeof ref === 'function') ref(el)
        else if (ref) (ref as React.MutableRefObject<HTMLTextAreaElement | null>).current = el
      }}
      rows={1}
      value={value}
      className={`block w-full resize-none overflow-hidden bg-transparent text-stone-900 placeholder-stone-400 outline-none ${className}`}
      {...rest}
    />
  )
}

export function RecipeFormSkeleton() {
  return (
    <JournalShell>
      <div className="flex h-10 items-center justify-between">
        <LightSkeleton className="h-10 w-10 !rounded-full" />
        <LightSkeleton className="h-5 w-32" />
      </div>
      <ScrollArea className="-mx-4 space-y-5 !overflow-hidden px-4">
        <LightSkeleton className="h-9 w-56" />
        <LightSkeleton className="h-16 w-full" />
        <LightSkeleton className="h-40 w-full !rounded-3xl" />
      </ScrollArea>
      <div className="flex items-center gap-3">
        <LightSkeleton className="h-14 flex-1 !rounded-3xl" />
        <LightSkeleton className="h-14 w-14 !rounded-full" />
      </div>
    </JournalShell>
  )
}
