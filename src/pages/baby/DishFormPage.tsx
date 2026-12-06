import { useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { FAB_SPACE, Fab, FabGroup, FabSkeleton } from '../../components/ui/Fab'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL } from '../../components/ui/listStyle'
import { Skeleton } from '../../components/ui/Skeleton'
import { useChanged, useUnsavedChanges } from '../../components/UnsavedGuard'
import { extractDishIngredients } from '../../lib/gemini'
import { cleanName, nameKey, saveDishLib, suggestNames, uniqueNames, type DishInfo, type IngredientInfo } from './data/menu'
import { DishCard, ingredientNamer, newRow, type Row } from './MenuDayPage'
import { libFrom, useHistory } from './MenuListsPage'

// Thêm / Sửa 1 món trong KHO MÓN ĂN (mở từ màn hình Món ăn):
//   /baby/foods/dishes/new          thêm món mới
//   /baby/foods/dishes/edit?name=…  sửa món đó (tên + nguyên liệu)
// Thẻ nhập giống Thực đơn 1 ngày (`DishCard`): gõ tên có gợi ý các món ĐÃ CÓ trong kho (chọn 1 gợi ý = mở món đó để sửa, không tạo trùng),
// gõ nguyên liệu có gợi ý nguyên liệu đã từng dùng, tên "A + B" tự thêm nguyên liệu A, B.
// FAB: [X huỷ] ([xoá] khi sửa) [lưu]. Lưu = ghi cả kho (`saveDishLib`), trùng tên món khác thì báo lỗi; đổi tên thì đổi luôn tên món đó
// trong các thực đơn đã lập. Xoá hỏi lại bằng hộp thoại. Lưu / xoá / huỷ xong về màn hình Món ăn.

const BACK = '/baby/foods/dishes'

export function DishFormPage({ edit }: { edit?: boolean }) {
  const [params] = useSearchParams()
  const { actor, history } = useHistory()
  if (!history) return <DishFormPageSkeleton edit={edit} />
  const name = params.get('name') ?? ''
  const current = edit ? history.dishes.find((d) => d.key === nameKey(name)) : undefined
  if (edit && !current) return <Navigate to={BACK} replace />
  return <DishForm key={current?.key ?? 'new'} current={current} dishes={history.dishes} ingredients={history.ingredients} actor={actor} />
}

function DishForm({
  current,
  dishes,
  ingredients,
  actor,
}: {
  current?: DishInfo
  dishes: DishInfo[]
  ingredients: IngredientInfo[]
  actor: { uid: string; name: string }
}) {
  const [row, setRow] = useState<Row>(() => newRow(current ? { name: current.name, ingredients: current.ingredients } : undefined))
  const [saving, setSaving] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const { canonical, namedIngredients } = ingredientNamer(ingredients)

  const dirty = useChanged({ name: row.name, ingredients: row.ingredients, draft: row.draft })
  const leave = useUnsavedChanges(dirty && !saving, () => void save())

  const fillFromName = () =>
    setRow((r) => {
      const add = namedIngredients(r.name)
      return add.length ? { ...r, ingredients: uniqueNames([...r.ingredients, ...add]) } : r
    })
  const addIngredient = (text: string) => {
    const name = cleanName(text)
    if (!name) return
    setRow((r) => ({ ...r, ingredients: uniqueNames([...r.ingredients, canonical(name)]), draft: '' }))
  }

  // FAB AI: món có dấu "+" tách ngay ở máy; không có "+" thì gọi Gemini tìm nguyên liệu chưa có từ tên món
  async function fillWithAi() {
    setError('')
    setNotice('')
    const name = cleanName(row.name)
    if (!name) return setError('Vui lòng nhập tên món ăn trước.')
    if (name.includes('+')) {
      const merged = uniqueNames([...row.ingredients, ...namedIngredients(name)])
      const added = merged.length - row.ingredients.length
      if (added > 0) setRow((r) => ({ ...r, ingredients: merged }))
      return setNotice(added > 0 ? `Đã tách thêm ${added} nguyên liệu theo dấu "+".` : 'Món có dấu "+" đã có đủ nguyên liệu.')
    }
    setExtracting(true)
    try {
      const [found] = await extractDishIngredients(
        [{ name, existing: row.ingredients }],
        ingredients.map((i) => i.name),
      )
      const extra = (found ?? []).map(canonical)
      const added = uniqueNames([...row.ingredients, ...extra]).length - row.ingredients.length
      if (added > 0) {
        setRow((r) => ({ ...r, ingredients: uniqueNames([...r.ingredients, ...extra]) }))
      }
      setNotice(added > 0 ? `AI đã điền thêm ${added} nguyên liệu mới.` : 'Không tìm thấy nguyên liệu mới nào trong tên món.')
    } catch (err) {
      console.error(err)
      setError(err instanceof Error ? err.message : 'Không gọi được AI, vui lòng thử lại.')
    } finally {
      setExtracting(false)
    }
  }

  async function save() {
    setError('')
    setNotice('')
    const ings = uniqueNames([...row.ingredients, ...namedIngredients(row.name), ...(cleanName(row.draft) ? [canonical(row.draft)] : [])])
    const name = cleanName(row.name) || ings.join(' + ')
    if (!name) return setError('Vui lòng nhập tên món ăn.')
    const key = nameKey(name)
    const dup = dishes.find((d) => d.key === key && d.key !== current?.key)
    if (dup) return setError(`Món "${dup.name}" đã có trong kho. Chạm gợi ý để sửa món đó.`)
    const dish = { name, ingredients: ings }
    const list = libFrom(dishes)
    const i = current ? dishes.findIndex((d) => d.key === current.key) : -1
    if (i >= 0) list[i] = dish
    else list.push(dish)
    setSaving(true)
    try {
      await saveDishLib(list, actor, current && current.name !== name ? { from: current.name, to: name } : undefined)
      leave(BACK)
    } catch (err) {
      console.error(err)
      setError('Lưu món ăn thất bại, vui lòng thử lại.')
      setSaving(false)
    }
  }

  async function remove() {
    if (!current) return
    setSaving(true)
    try {
      await saveDishLib(libFrom(dishes.filter((d) => d.key !== current.key)), actor)
      leave(BACK)
    } catch (err) {
      console.error(err)
      setError('Xoá món thất bại, vui lòng thử lại.')
      setSaving(false)
      setAsking(false)
    }
  }

  return (
    <PageShell>
      <AppHeader title={current ? 'Sửa món ăn' : 'Thêm món ăn'} subtitle={current ? `Kho món ăn · ${current.name}` : 'Kho món ăn'} backTo={BACK} />
      {error && <Alert type="error">{error}</Alert>}
      {notice && !error && <Alert type="success">{notice}</Alert>}
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} ${FAB_SPACE}`}>
        <div data-no-swipe>
          <DishCard
            index={0}
            row={row}
            namePlaceholder="Tên món ăn"
            dishTips={(text) => (text.trim() ? suggestNames(dishes, text, current ? [current.name] : []) : [])}
            ingredientTips={(text) => suggestNames(ingredients, text, row.ingredients)}
            onName={(name) => setRow((r) => ({ ...r, name }))}
            onNameDone={fillFromName}
            // Chọn 1 món đã có trong kho = mở món đó để sửa (không tạo món trùng)
            onPickDish={(d) => leave(`/baby/foods/dishes/edit?name=${encodeURIComponent(d.name)}`, { replace: true })}
            onDraft={(draft) => setRow((r) => ({ ...r, draft }))}
            onAddIngredient={addIngredient}
            onRemoveIngredient={(name) => setRow((r) => ({ ...r, ingredients: r.ingredients.filter((n) => n !== name) }))}
          />
        </div>
      </ScrollArea>
      <FabGroup>
        <Fab icon="cancel" label="Huỷ chỉnh sửa" variant="secondary" onClick={() => leave(BACK)} disabled={saving || extracting} />
        <Fab
          icon="sparkle"
          label="AI trích xuất nguyên liệu từ tên món"
          variant="secondary"
          loading={extracting}
          disabled={saving}
          onClick={() => void fillWithAi()}
        />
        {current && <Fab icon="delete" label="Xoá món" variant="danger" onClick={() => setAsking(true)} disabled={saving || extracting} />}
        <Fab icon="save" label="Lưu món ăn" loading={saving} disabled={extracting} dirty={dirty} onClick={() => void save()} />
      </FabGroup>
      {asking && current && (
        <ConfirmDialog title="Xoá món ăn?" confirmLabel="Xoá" danger loading={saving} onCancel={() => setAsking(false)} onConfirm={() => void remove()}>
          Xoá món <b className="text-white">{current.name}</b> khỏi kho món ăn? Thực đơn các ngày đã lập vẫn giữ nguyên.
        </ConfirmDialog>
      )}
    </PageShell>
  )
}

export function DishFormPageSkeleton({ edit }: { edit?: boolean }) {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} !overflow-hidden`}>
        <div className={`${LIST_CARD} space-y-2 p-3`}>
          <Skeleton className="h-12 w-full" />
          <div className="flex gap-1.5">
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-16" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-12 min-w-0 flex-1" />
            <Skeleton className="h-12 w-12" />
          </div>
        </div>
      </ScrollArea>
      <FabSkeleton count={edit ? 4 : 3} />
    </PageShell>
  )
}
