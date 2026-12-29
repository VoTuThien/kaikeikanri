import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { FAB_SPACE, Fab, FabGroup, FabSkeleton, LineIcon } from '../../components/ui/Fab'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { ImagePicker } from '../../components/ui/ImagePicker'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL } from '../../components/ui/listStyle'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField } from '../../components/ui/TextField'
import { recognizeMealPhotoDishes } from '../../lib/gemini'
import { shrinkImage } from '../../lib/image'
import { useBaby } from './data/BabyContext'
import {
  MAX_MEAL_PHOTOS,
  addMealPhotos,
  addMealToDay,
  cleanName,
  dateLabel,
  deleteMealFromDay,
  deleteMealPhoto,
  menuHistory,
  nameKey,
  renameMeal,
  saveMealNote,
  swapOrMoveDay,
  useAllMenus,
  useDayPhotos,
  useDishLibrary,
  useMonthMenu,
  type MealEntry,
  type MonthMenu,
} from './data/menu'

// Màn hình trung gian của 1 ngày (/baby/foods/day/YYYY-MM-DD):
// - Tạo / sửa tên / xoá các buổi ăn trong ngày (vd Cữ sáng, Cữ trưa, Cữ chiều, Bữa phụ...).
// - Mỗi buổi ăn có: danh sách món (chạm để mở màn hình sửa món /baby/foods/day/:date/:mealId),
//   ghi chú riêng của buổi ăn (rời ô là lưu), tối đa 2 hình ảnh (chạm hình nhỏ mở popup xem lớn & xoá ảnh),
//   và nút gọi Gemini Vision AI đọc hình ảnh bữa ăn để tạo sẵn danh sách món + nguyên liệu.
// - FAB lịch: Chuyển / Đổi toàn bộ buổi ăn (kèm ảnh) với 1 ngày khác bất kỳ.

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const MEAL_PRESETS = ['Cữ sáng', 'Cữ trưa', 'Cữ chiều', 'Cữ tối', 'Bữa phụ']

function parseDate(text: string | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '')
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  if (d.getMonth() !== +m[2] - 1) return null
  return { iso: text!, month: `${m[1]}-${m[2]}`, day: +m[3], date: d }
}

function nextSuggestedMealName(meals: MealEntry[]) {
  const used = new Set(meals.map((m) => nameKey(m.name)))
  for (const p of MEAL_PRESETS) {
    if (!used.has(nameKey(p))) return p
  }
  return `Cữ ${meals.length + 1}`
}

export function MenuDayMealsPage() {
  const { date: dateParam } = useParams()
  const parsed = parseDate(dateParam)
  const { loading, child, actor } = useBaby()
  const childId = child?.id ?? null
  const days = useMonthMenu(actor.uid, childId, parsed?.month ?? '0000-00')
  const all = useAllMenus(actor.uid, childId)
  const library = useDishLibrary(actor.uid)
  const photos = useDayPhotos(actor.uid, childId, parsed?.iso ?? null)

  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [creating, setCreating] = useState(false)
  const [mealModal, setMealModal] = useState<{ mode: 'add' } | { mode: 'rename'; meal: MealEntry } | null>(null)
  const [deletingMeal, setDeletingMeal] = useState<MealEntry | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [uploadingMealId, setUploadingMealId] = useState<string | null>(null)
  const [analyzingMealId, setAnalyzingMealId] = useState<string | null>(null)
  const [viewer, setViewer] = useState<{ mealId: string; index: number } | null>(null)
  const [swapOpen, setSwapOpen] = useState(false)

  const photoMap = useMemo(() => new Map((photos ?? []).map((p) => [p.id, p.data])), [photos])

  if (!parsed) return <Navigate to="/baby/foods" replace />
  if (loading || !days || !all || !library) return <MenuDayMealsPageSkeleton />

  const allMenus = all
  const dayData = days[String(parsed.day)]
  const meals = dayData?.meals ?? []
  const backTo = `/baby/foods?month=${parsed.month}`
  const dayLabel = dateLabel(parsed.iso)
  const childName = child?.nickname || child?.name || ''
  const history = menuHistory(allMenus, library)

  async function quickAdd(name: string) {
    if (!parsed) return
    setError('')
    setNotice('')
    setCreating(true)
    try {
      await addMealToDay(childId, parsed.month, parsed.day, meals, name, actor)
    } catch (err) {
      console.error(err)
      setError('Không thêm được buổi ăn, vui lòng thử lại.')
    } finally {
      setCreating(false)
    }
  }

  async function submitMealModal(name: string) {
    if (!parsed || !mealModal) return
    const trimmed = cleanName(name)
    if (!trimmed) return
    setError('')
    setNotice('')
    setCreating(true)
    try {
      if (mealModal.mode === 'add') {
        await addMealToDay(childId, parsed.month, parsed.day, meals, trimmed, actor)
      } else {
        await renameMeal(childId, parsed.month, parsed.day, meals, mealModal.meal.id, trimmed, actor)
      }
      setMealModal(null)
    } catch (err) {
      console.error(err)
      setError(mealModal.mode === 'add' ? 'Không thêm được buổi ăn.' : 'Đổi tên buổi ăn thất bại.')
    } finally {
      setCreating(false)
    }
  }

  async function confirmDeleteMeal() {
    if (!parsed || !deletingMeal) return
    setError('')
    setDeletingBusy(true)
    try {
      await deleteMealFromDay(childId, parsed.month, parsed.day, meals, deletingMeal.id, actor)
      setDeletingMeal(null)
    } catch (err) {
      console.error(err)
      setError('Xoá buổi ăn thất bại, vui lòng thử lại.')
    } finally {
      setDeletingBusy(false)
    }
  }

  async function handlePickPhotos(meal: MealEntry, e: ChangeEvent<HTMLInputElement>) {
    if (!parsed) return
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return

    const room = Math.max(0, MAX_MEAL_PHOTOS - meal.photoIds.length)
    if (room === 0) return setError(`Mỗi buổi ăn chỉ chọn tối đa ${MAX_MEAL_PHOTOS} hình.`)
    const pickedFiles = files.slice(0, room)
    const skipped = files.length - pickedFiles.length

    setError('')
    setNotice('')
    setUploadingMealId(meal.id)
    try {
      const compressed: string[] = []
      for (const f of pickedFiles) {
        compressed.push(await shrinkImage(f, 900, 0.72))
      }
      await addMealPhotos(childId, parsed.iso, meals, meal.id, compressed, actor)
      if (skipped > 0) {
        setNotice(`Đã thêm ${compressed.length} hình (tối đa ${MAX_MEAL_PHOTOS} hình mỗi buổi).`)
        window.setTimeout(() => setNotice(''), 3000)
      }
    } catch (err) {
      console.error(err)
      setError('Không lưu được hình ảnh. Hãy thử ảnh khác nhẹ hơn.')
    } finally {
      setUploadingMealId(null)
    }
  }

  async function handleDeletePhoto(mealId: string, photoId: string) {
    if (!parsed) return
    setError('')
    try {
      await deleteMealPhoto(childId, parsed.iso, meals, mealId, photoId, actor)
      setViewer(null)
    } catch (err) {
      console.error(err)
      setError('Xoá hình thất bại, vui lòng thử lại.')
    }
  }

  async function handleAiFromPhotos(meal: MealEntry) {
    if (!parsed) return
    setError('')
    setNotice('')
    const dataUrls = meal.photoIds.map((pid) => photoMap.get(pid)).filter((x): x is string => !!x)
    if (dataUrls.length === 0) {
      return setError('Hình ảnh đang tải hoặc chưa sẵn sàng, vui lòng thử lại sau giây lát.')
    }
    setAnalyzingMealId(meal.id)
    try {
      const knownDishes = history.dishes.map((d) => d.name)
      const knownIngredients = history.ingredients.map((i) => i.name)
      const recognized = await recognizeMealPhotoDishes(dataUrls, knownDishes, knownIngredients)
      if (recognized.length === 0) {
        setError('AI chưa nhận diện được món ăn nào trong hình. Hãy thử hình rõ hơn hoặc bấm vào buổi ăn để nhập tay.')
        return
      }
      navigate(`/baby/foods/day/${parsed.iso}/${meal.id}`, { state: { aiDishes: recognized } })
    } catch (err) {
      console.error(err)
      setError(err instanceof Error ? err.message : 'Không gọi được AI phân tích hình ảnh, vui lòng thử lại.')
    } finally {
      setAnalyzingMealId(null)
    }
  }

  async function handleSwapDay(targetIso: string) {
    if (!parsed) return
    setError('')
    try {
      await swapOrMoveDay(childId, parsed.iso, targetIso, allMenus, actor)
      setSwapOpen(false)
      navigate(`/baby/foods/day/${targetIso}`, { replace: true })
    } catch (err) {
      console.error(err)
      setError('Chuyển / đổi ngày thất bại, vui lòng thử lại.')
    }
  }

  const viewerMeal = viewer ? meals.find((m) => m.id === viewer.mealId) ?? null : null
  const viewerPhotos = viewerMeal ? viewerMeal.photoIds.map((id) => ({ id, data: photoMap.get(id) ?? '' })).filter((p) => p.data) : []

  return (
    <PageShell>
      <AppHeader
        title="Các buổi ăn"
        subtitle={`${WEEKDAY[parsed.date.getDay()]}, ${dayLabel}${childName ? ` · ${childName}` : ''} · ${meals.length} buổi`}
        backTo={backTo}
      />

      {error && <Alert type="error">{error}</Alert>}
      {notice && !error && <Alert type="success">{notice}</Alert>}

      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} ${FAB_SPACE}`}>
        {meals.length === 0 ? (
          <GlassPanel className="space-y-4 text-center">
            <p className="text-sm leading-5 text-white/75">
              Ngày {dayLabel} chưa có buổi ăn nào. Chọn nhanh 1 buổi bên dưới hoặc bấm dấu <b className="text-white">+</b> để tạo buổi ăn mới.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {MEAL_PRESETS.slice(0, 4).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={creating}
                  onClick={() => void quickAdd(p)}
                  className="border border-white/25 bg-white/10 px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/20 active:scale-95 disabled:opacity-50"
                >
                  + {p}
                </button>
              ))}
            </div>
          </GlassPanel>
        ) : (
          <div className={LIST_CARDS_GAP} data-no-swipe>
            {meals.map((meal) => (
              <MealCard
                key={meal.id}
                meal={meal}
                photoMap={photoMap}
                uploading={uploadingMealId === meal.id}
                analyzing={analyzingMealId === meal.id}
                busy={!!uploadingMealId || !!analyzingMealId}
                onOpenDishes={() => navigate(`/baby/foods/day/${parsed.iso}/${meal.id}`)}
                onRename={() => setMealModal({ mode: 'rename', meal })}
                onDelete={() => setDeletingMeal(meal)}
                onPickPhotos={(e) => void handlePickPhotos(meal, e)}
                onOpenPhoto={(index) => setViewer({ mealId: meal.id, index })}
                onAnalyze={() => void handleAiFromPhotos(meal)}
                onSaveNote={(note) => saveMealNote(childId, parsed.month, parsed.day, meals, meal.id, note, actor)}
              />
            ))}
          </div>
        )}
      </ScrollArea>

      <FabGroup>
        {meals.length > 0 && (
          <Fab
            icon="calendar"
            label="Chuyển hoặc đổi thực đơn với ngày khác"
            variant="secondary"
            disabled={!!analyzingMealId || !!uploadingMealId}
            onClick={() => {
              setError('')
              setSwapOpen(true)
            }}
          />
        )}
        <Fab
          icon="add"
          label="Thêm buổi ăn"
          loading={creating}
          disabled={!!analyzingMealId || !!uploadingMealId}
          onClick={() => {
            setError('')
            setMealModal({ mode: 'add' })
          }}
        />
      </FabGroup>

      {mealModal && (
        <MealNameDialog
          title={mealModal.mode === 'add' ? 'Thêm buổi ăn' : 'Đổi tên buổi ăn'}
          confirmLabel={mealModal.mode === 'add' ? 'Tạo buổi' : 'Lưu tên'}
          initialName={mealModal.mode === 'add' ? nextSuggestedMealName(meals) : mealModal.meal.name}
          loading={creating}
          onCancel={() => setMealModal(null)}
          onSubmit={(name) => void submitMealModal(name)}
        />
      )}

      {deletingMeal && (
        <ConfirmDialog
          title="Xoá buổi ăn?"
          confirmLabel="Xoá"
          danger
          loading={deletingBusy}
          onCancel={() => setDeletingMeal(null)}
          onConfirm={() => void confirmDeleteMeal()}
        >
          Xoá <b className="text-white">{deletingMeal.name}</b> cùng toàn bộ món ăn, ghi chú và hình ảnh của buổi này?
        </ConfirmDialog>
      )}

      {viewer && viewerMeal && viewerPhotos.length > 0 && (
        <PhotoViewerPopup
          title={viewerMeal.name}
          photos={viewerPhotos}
          initialIndex={Math.min(viewer.index, viewerPhotos.length - 1)}
          onDelete={(photoId) => handleDeletePhoto(viewerMeal.id, photoId)}
          onClose={() => setViewer(null)}
        />
      )}

      {swapOpen && (
        <SwapDayDialog
          fromIso={parsed.iso}
          allMenus={all}
          onCancel={() => setSwapOpen(false)}
          onConfirm={(targetIso) => handleSwapDay(targetIso)}
        />
      )}
    </PageShell>
  )
}

function MealCard({
  meal,
  photoMap,
  uploading,
  analyzing,
  busy,
  onOpenDishes,
  onRename,
  onDelete,
  onPickPhotos,
  onOpenPhoto,
  onAnalyze,
  onSaveNote,
}: {
  meal: MealEntry
  photoMap: Map<string, string>
  uploading: boolean
  analyzing: boolean
  busy: boolean
  onOpenDishes: () => void
  onRename: () => void
  onDelete: () => void
  onPickPhotos: (e: ChangeEvent<HTMLInputElement>) => void
  onOpenPhoto: (index: number) => void
  onAnalyze: () => void
  onSaveNote: (note: string) => Promise<void>
}) {
  const canAddPhoto = meal.photoIds.length < MAX_MEAL_PHOTOS
  const loadedPhotoCount = meal.photoIds.filter((id) => photoMap.has(id)).length

  return (
    <div className={`${LIST_CARD} space-y-2.5 p-3`}>
      {/* Tiêu đề buổi ăn + nút đổi tên / xoá */}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <span className="block truncate text-base leading-6 font-bold">{meal.name}</span>
          <span className="block text-xs leading-4 text-white/60">
            {meal.dishes.length > 0 ? `${meal.dishes.length} món` : 'Chưa có món ăn'}
            {meal.photoIds.length > 0 ? ` · ${meal.photoIds.length}/${MAX_MEAL_PHOTOS} hình` : ''}
          </span>
        </div>
        <button
          type="button"
          aria-label={`Đổi tên ${meal.name}`}
          onClick={onRename}
          className="flex h-9 w-9 shrink-0 items-center justify-center border border-white/20 bg-white/10 transition active:scale-95"
        >
          <LineIcon icon="edit" className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={`Xoá ${meal.name}`}
          onClick={onDelete}
          className="flex h-9 w-9 shrink-0 items-center justify-center border border-rose-300/30 bg-rose-500/20 transition active:scale-95"
        >
          <LineIcon icon="delete" className="h-4 w-4" />
        </button>
      </div>

      {/* Khu vực danh sách món ăn: bấm để mở màn hình nhập/sửa danh sách món */}
      <button
        type="button"
        onClick={onOpenDishes}
        className="flex w-full items-center gap-2 border border-white/15 bg-white/[0.06] px-3 py-2.5 text-left transition hover:bg-white/10 active:bg-white/15"
      >
        <div className="min-w-0 flex-1 space-y-1">
          {meal.dishes.length > 0 ? (
            meal.dishes.map((d, i) => (
              <div key={i} className="min-w-0">
                <span className="block truncate text-sm leading-5 font-semibold text-white">• {d.name}</span>
                {d.ingredients.length > 0 && (
                  <span className="block truncate pl-3 text-xs leading-4 text-white/55">{d.ingredients.join(', ')}</span>
                )}
              </div>
            ))
          ) : (
            <span className="block text-sm leading-5 text-white/55">+ Chạm để thêm danh sách món ăn</span>
          )}
        </div>
        <span className="shrink-0 text-xl leading-none text-white/50">›</span>
      </button>

      {/* Khu vực hình ảnh buổi ăn (tối đa 2 hình) */}
      <div className="grid grid-cols-2 gap-2">
        {meal.photoIds.map((pid, idx) => {
          const src = photoMap.get(pid)
          return (
            <button
              key={pid}
              type="button"
              aria-label={`Xem hình ${idx + 1} của ${meal.name}`}
              disabled={!src}
              onClick={() => onOpenPhoto(idx)}
              className="relative aspect-[4/3] w-full overflow-hidden border border-white/20 bg-black/25 transition active:scale-[0.98]"
            >
              {src ? <img src={src} alt={`${meal.name} - hình ${idx + 1}`} className="h-full w-full object-cover" /> : <Skeleton className="h-full w-full" />}
            </button>
          )
        })}

        {canAddPhoto && (
          <ImagePicker
            label={`Thêm hình cho ${meal.name}`}
            multiple={MAX_MEAL_PHOTOS - meal.photoIds.length > 1}
            disabled={busy}
            onChange={onPickPhotos}
            className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 border border-dashed border-white/30 bg-white/[0.04] px-2 text-center text-xs leading-4 text-white/75 transition active:bg-white/10"
          >
            {uploading ? (
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            ) : (
              <>
                <LineIcon icon="add" className="h-5 w-5" />
                <span>
                  Thêm hình ({meal.photoIds.length}/{MAX_MEAL_PHOTOS})
                </span>
              </>
            )}
          </ImagePicker>
        )}
      </div>

      {/* Nút gọi AI tạo danh sách món ăn từ hình đã chọn của buổi này */}
      {meal.photoIds.length > 0 && (
        <button
          type="button"
          disabled={busy || loadedPhotoCount === 0}
          onClick={onAnalyze}
          className="flex h-10 w-full items-center justify-center gap-2 border border-fuchsia-300/35 bg-gradient-to-r from-fuchsia-500/35 to-indigo-500/35 px-3 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
        >
          {analyzing ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              <span>AI đang nhận diện món ăn...</span>
            </>
          ) : (
            <>
              <LineIcon icon="sparkle" className="h-4 w-4" />
              <span>AI tạo món từ hình ({meal.photoIds.length})</span>
            </>
          )}
        </button>
      )}

      {/* Ghi chú riêng cho buổi ăn này (rời ô tự lưu) */}
      <MealNoteField label={`Ghi chú ${meal.name}`} value={meal.note} onSave={onSaveNote} />
    </div>
  )
}

function MealNoteField({ label, value, onSave }: { label: string; value: string; onSave: (text: string) => Promise<void> }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(value)
  const [focused, setFocused] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!focused) setText(value)
  }, [value, focused])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.max(40, el.scrollHeight)}px`
  }, [text])

  async function blur() {
    setFocused(false)
    const next = text.replace(/\s+$/, '')
    if (next === value) return
    setSaving(true)
    try {
      await onSave(next)
    } catch (err) {
      console.error(err)
      setText(value)
    } finally {
      setSaving(false)
    }
  }

  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={label}
      placeholder="Ghi chú buổi ăn (vd: bé ăn hết 150ml)..."
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={blur}
      className={`block min-h-10 w-full resize-none overflow-hidden border border-white/15 bg-black/20 px-3 py-2 text-sm leading-5 text-white placeholder:text-white/40 outline-none focus:border-white/40 ${
        saving ? 'opacity-60' : ''
      }`}
    />
  )
}

function MealNameDialog({
  title,
  confirmLabel,
  initialName,
  loading,
  onCancel,
  onSubmit,
}: {
  title: string
  confirmLabel: string
  initialName: string
  loading: boolean
  onCancel: () => void
  onSubmit: (name: string) => void
}) {
  const [name, setName] = useState(initialName)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!cleanName(name)) return
    onSubmit(name)
  }

  return createPortal(
    <div data-no-swipe className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => !loading && onCancel()}>
      <div
        role="dialog"
        aria-label={title}
        className="w-full max-w-sm space-y-4 border border-white/25 bg-indigo-950/95 p-5 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base leading-6 font-bold">{title}</h2>
        <form onSubmit={submit} className="space-y-3">
          <TextField
            id="meal-name-input"
            label="Tên buổi ăn"
            placeholder="Ví dụ: Cữ sáng, Cữ trưa, Bữa phụ"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoFocus
          />
          <div className="flex flex-wrap gap-1.5">
            {MEAL_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setName(p)}
                className={`border px-2.5 py-1 text-xs font-medium transition active:scale-95 ${
                  nameKey(name) === nameKey(p) ? 'border-fuchsia-300 bg-fuchsia-500/40 text-white' : 'border-white/20 bg-white/10 text-white/80'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" disabled={loading} onClick={onCancel}>
              Huỷ
            </Button>
            <Button type="submit" variant="primary" loading={loading} disabled={!cleanName(name)}>
              {confirmLabel}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

function PhotoViewerPopup({
  title,
  photos,
  initialIndex,
  onDelete,
  onClose,
}: {
  title: string
  photos: { id: string; data: string }[]
  initialIndex: number
  onDelete: (photoId: string) => Promise<void>
  onClose: () => void
}) {
  const [index, setIndex] = useState(initialIndex)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const safeIndex = Math.max(0, Math.min(index, photos.length - 1))
  const current = photos[safeIndex]

  async function doDelete() {
    if (!current) return
    setDeleting(true)
    try {
      await onDelete(current.id)
    } finally {
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  return createPortal(
    <div
      data-no-swipe
      className="fixed inset-0 z-50 flex flex-col bg-black/85 px-4 pt-[max(1rem,calc(env(safe-area-inset-top)+0.5rem))] pb-[max(1rem,calc(env(safe-area-inset-bottom)+0.5rem))] backdrop-blur-md"
      onClick={() => !deleting && onClose()}
    >
      <div className="flex items-center justify-between gap-2 text-white" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold">{title}</p>
          <p className="text-xs text-white/65">
            Hình {safeIndex + 1}/{photos.length}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={deleting}
          className="h-9 border border-white/25 bg-white/15 px-3 text-sm font-semibold text-white active:scale-95"
        >
          Đóng
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center py-4" onClick={(e) => e.stopPropagation()}>
        {current && <img src={current.data} alt={title} className="max-h-full max-w-full object-contain" />}
        {photos.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Hình trước"
              onClick={() => {
                setConfirmDelete(false)
                setIndex((i) => (i - 1 + photos.length) % photos.length)
              }}
              className="absolute left-1 flex h-10 w-10 items-center justify-center border border-white/25 bg-black/60 text-2xl text-white active:scale-95"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Hình tiếp theo"
              onClick={() => {
                setConfirmDelete(false)
                setIndex((i) => (i + 1) % photos.length)
              }}
              className="absolute right-1 flex h-10 w-10 items-center justify-center border border-white/25 bg-black/60 text-2xl text-white active:scale-95"
            >
              ›
            </button>
          </>
        )}
      </div>

      <div className="flex justify-center gap-2 pb-2" onClick={(e) => e.stopPropagation()}>
        {confirmDelete ? (
          <>
            <Button type="button" variant="secondary" disabled={deleting} onClick={() => setConfirmDelete(false)}>
              Huỷ
            </Button>
            <Button type="button" variant="danger" loading={deleting} onClick={() => void doDelete()}>
              Xác nhận xoá hình này
            </Button>
          </>
        ) : (
          <Button type="button" variant="danger" onClick={() => setConfirmDelete(true)}>
            Xoá hình này
          </Button>
        )}
      </div>
    </div>,
    document.body,
  )
}

function SwapDayDialog({
  fromIso,
  allMenus,
  onCancel,
  onConfirm,
}: {
  fromIso: string
  allMenus: Record<string, MonthMenu>
  onCancel: () => void
  onConfirm: (targetIso: string) => Promise<void>
}) {
  // Mặc định gợi ý ngày hôm sau
  const [targetIso, setTargetIso] = useState(() => {
    const [y, m, d] = fromIso.split('-').map(Number)
    const next = new Date(y, m - 1, d + 1)
    return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
  })
  const [busy, setBusy] = useState(false)

  const same = targetIso === fromIso
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(targetIso) && !same
  const targetDay = valid ? allMenus[targetIso.slice(0, 7)]?.[String(Number(targetIso.slice(8)))] : undefined
  const targetMealCount = targetDay?.meals.length ?? 0

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid) return
    setBusy(true)
    try {
      await onConfirm(targetIso)
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div data-no-swipe className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => !busy && onCancel()}>
      <div
        role="dialog"
        aria-label="Chuyển hoặc đổi ngày"
        className="w-full max-w-sm space-y-4 border border-white/25 bg-indigo-950/95 p-5 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base leading-6 font-bold">Chuyển / Đổi thực đơn</h2>
        <form onSubmit={submit} className="space-y-3">
          <TextField id="swap-target-date" label="Chọn ngày đích" type="date" value={targetIso} onChange={(e) => setTargetIso(e.target.value)} />
          <p className="text-xs leading-5 text-white/75">
            {same
              ? 'Hãy chọn 1 ngày khác với ngày hiện tại.'
              : !valid
                ? 'Vui lòng chọn ngày hợp lệ.'
                : targetMealCount > 0
                  ? `Ngày ${dateLabel(targetIso)} đã có ${targetMealCount} buổi ăn — 2 ngày sẽ ĐỔI toàn bộ buổi ăn & hình ảnh cho nhau.`
                  : `Ngày ${dateLabel(targetIso)} đang trống — toàn bộ buổi ăn & hình ảnh của ngày ${dateLabel(fromIso)} sẽ được CHUYỂN sang ngày này.`}
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
              Huỷ
            </Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!valid}>
              {targetMealCount > 0 ? 'Đổi 2 ngày' : 'Chuyển ngày'}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

export function MenuDayMealsPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} !overflow-hidden`}>
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className={`${LIST_CARD} space-y-2.5 p-3`}>
            <div className="flex items-center justify-between gap-2">
              <div className="space-y-1">
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-3 w-20" />
              </div>
              <div className="flex gap-2">
                <Skeleton className="h-9 w-9" />
                <Skeleton className="h-9 w-9" />
              </div>
            </div>
            <Skeleton className="h-14 w-full" />
            <div className="grid grid-cols-2 gap-2">
              <Skeleton className="aspect-[4/3] w-full" />
              <Skeleton className="aspect-[4/3] w-full" />
            </div>
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
      </ScrollArea>
      <FabSkeleton count={2} />
    </PageShell>
  )
}
