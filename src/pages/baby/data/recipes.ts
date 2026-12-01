import { doc, onSnapshot, orderBy, query, serverTimestamp, Timestamp, where, writeBatch, type DocumentData } from 'firebase/firestore'
import { familyCol } from '../../../lib/family'
import { commit, requireDb, type Actor } from '../../../lib/firestore'
import { familyKey, useLiveQuery } from '../../../lib/liveQuery'

// NHẬT KÝ CÔNG THỨC ăn dặm của cả gia đình (màn hình /baby/recipes):
//   families/{familyId}/babyRecipes/{id}        nội dung chữ + ảnh bìa nhỏ (để danh sách tải nhẹ)
//     { title, body, ingredients: [{ name, amount }], steps: string[], age (tháng, 12 = "12 tháng+") | null,
//       meal "breakfast" | "lunch" | "dinner" | "snack" | null, note, cover (ảnh bìa ~480px, data URL) | null,
//       photoCount, createdAt, updatedAt, createdByName, updatedByName }
//   families/{familyId}/babyRecipePhotos/{photoId}   MỖI ẢNH 1 TÀI LIỆU: { recipeId, order, data (data URL JPEG ≤ 900px, ~100KB) }
//     chỉ tải khi mở xem / sửa 1 công thức.
// KHÔNG dùng Firebase Storage (gói miễn phí Spark không còn tạo được Storage, phải lên Blaze): ảnh lưu thẳng trong Firestore dạng data URL.
// Mỗi tài liệu Firestore tối đa 1MB nên tách mỗi ảnh 1 tài liệu → số ảnh / công thức chỉ giới hạn bởi `MAX_PHOTOS`
// (gói Spark: 1GB dữ liệu ≈ 10.000 ảnh, 50.000 lượt đọc / ngày — mở 1 công thức n ảnh tốn n lượt).

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack'
export const MEALS: { id: Meal; label: string }[] = [
  { id: 'breakfast', label: 'Bữa sáng' },
  { id: 'lunch', label: 'Bữa trưa' },
  { id: 'dinner', label: 'Bữa tối' },
  { id: 'snack', label: 'Bữa phụ' },
]
export const mealLabel = (m: Meal | null) => MEALS.find((x) => x.id === m)?.label ?? ''

// Độ tuổi phù hợp (tháng); 12 = từ 12 tháng trở lên
export const AGES = [6, 7, 8, 9, 10, 11, 12]
export const ageLabel = (a: number | null) => (a == null ? '' : a >= 12 ? '12 tháng+' : `${a} tháng`)

export interface Ingredient {
  name: string
  amount: string
}
export interface Recipe {
  id: string
  title: string
  body: string
  ingredients: Ingredient[]
  steps: string[]
  age: number | null
  meal: Meal | null
  note: string
  cover: string | null
  photoCount: number
  createdAt: Date
  updatedAt: Date
  createdByName: string
}
// 1 ảnh của công thức; id = null là ảnh mới chưa lưu
export interface RecipePhoto {
  id: string | null
  data: string
}
export type RecipeInput = Omit<Recipe, 'id' | 'cover' | 'photoCount' | 'createdAt' | 'updatedAt' | 'createdByName'>

export const MAX_PHOTOS = 30

const recipesCol = () => familyCol('babyRecipes')
const photosCol = () => familyCol('babyRecipePhotos')

const toDate = (v: unknown) => (v instanceof Timestamp ? v.toDate() : new Date())
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function toRecipe(id: string, d: DocumentData): Recipe {
  const meal = MEALS.some((m) => m.id === d.meal) ? (d.meal as Meal) : null
  return {
    id,
    title: str(d.title),
    body: str(d.body),
    ingredients: Array.isArray(d.ingredients) ? d.ingredients.map((x: Partial<Ingredient>) => ({ name: str(x?.name), amount: str(x?.amount) })) : [],
    steps: Array.isArray(d.steps) ? d.steps.map(str) : [],
    age: typeof d.age === 'number' ? d.age : null,
    meal,
    note: str(d.note),
    cover: typeof d.cover === 'string' ? d.cover : null,
    photoCount: Number(d.photoCount) || 0,
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
    createdByName: str(d.createdByName),
  }
}

// Mọi công thức của gia đình, mới nhất trước (realtime, có nhớ tạm). null = đang tải.
export function useRecipes(uid: string): Recipe[] | null {
  return useLiveQuery<Recipe[]>(uid ? familyKey('babyRecipes') : null, (on) =>
    onSnapshot(query(recipesCol(), orderBy('createdAt', 'desc')), (snap) =>
      on(
        snap.docs.map((d) => toRecipe(d.id, d.data({ serverTimestamps: 'estimate' }))),
        snap.metadata.fromCache,
      ),
    ),
  )
}

// Các ảnh của 1 công thức theo thứ tự (realtime). null = đang tải.
export function useRecipePhotos(uid: string, id: string | null): RecipePhoto[] | null {
  return useLiveQuery<RecipePhoto[]>(uid && id ? familyKey('babyRecipePhotos', id) : null, (on) =>
    onSnapshot(query(photosCol(), where('recipeId', '==', id)), (snap) =>
      on(
        snap.docs
          .map((d) => ({ id: d.id, data: str(d.get('data')), order: Number(d.get('order')) || 0 }))
          .filter((p) => p.data)
          .sort((a, b) => a.order - b.order)
          .map(({ id, data }) => ({ id, data })),
        snap.metadata.fromCache,
      ),
    ),
  )
}

// Thêm (id = null) / sửa 1 công thức: ghi công thức + ảnh mới + thứ tự ảnh + xoá ảnh đã bỏ (`removed` = id ảnh cũ) trong 1 batch. Trả về id.
export async function saveRecipe(id: string | null, input: RecipeInput, photos: RecipePhoto[], removed: string[], cover: string | null, by: Actor) {
  const ref = id ? doc(recipesCol(), id) : doc(recipesCol())
  const batch = writeBatch(requireDb())
  batch.set(
    ref,
    {
      ...input,
      cover,
      photoCount: photos.length,
      updatedAt: serverTimestamp(),
      updatedByName: by.name,
      ...(id ? {} : { createdAt: serverTimestamp(), createdBy: by.uid, createdByName: by.name }),
    },
    { merge: true },
  )
  photos.forEach((p, order) => {
    if (p.id) batch.update(doc(photosCol(), p.id), { order })
    else batch.set(doc(photosCol()), { recipeId: ref.id, order, data: p.data })
  })
  for (const pid of removed) batch.delete(doc(photosCol(), pid))
  await commit(batch.commit())
  return ref.id
}

// Xoá công thức + mọi ảnh của nó
export async function deleteRecipe(id: string, photoIds: string[]) {
  const batch = writeBatch(requireDb())
  batch.delete(doc(recipesCol(), id))
  for (const pid of photoIds) batch.delete(doc(photosCol(), pid))
  await commit(batch.commit())
}

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const pad = (n: number) => String(n).padStart(2, '0')
// "Thứ 2, 01/12/2026"
export const longDate = (d: Date) => `${WEEKDAY[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
