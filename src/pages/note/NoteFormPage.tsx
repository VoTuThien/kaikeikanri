import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { Button } from '../../components/ui/Button'
import { Fab, FabGroup, FabSkeleton } from '../../components/ui/Fab'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Icon3D } from '../../components/ui/Icon3D'
import { NumberField } from '../../components/ui/NumberField'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField } from '../../components/ui/TextField'
import { SIZE } from '../../components/ui/sizes'
import { useFamily } from '../../contexts/FamilyContext'
import type { Member } from '../family/data/api'
import { useMembers } from '../family/data/useMembers'
import { ALL_MEMBER, EditableList, EditableListSkeleton, LIST_CLASS, MemberPicker, MemberPickerSkeleton, recipientLabel, type EditRow, type SuggestItem } from './components'
import { createNote, mergeIntoNote, moveItemsToNewNote, updateNote } from './data/api'
import { useNote, useNoteDoc, useNotesTo } from './data/NoteContext'
import { cardUnitMap, cleanQty, cleanUnit, foldKey, hasQty, MAX_TEXT, noteText, noteTitle, sameKey, type Note, type NoteItem } from './data/types'
import { detectUnits } from '../../lib/gemini'
import { useChanged, useUnsavedChanges } from '../../components/UnsavedGuard'

// Tạo ghi chú (bước 2): nội dung bên trong 1 ghi chú — tạo mới (/note/sent/new?to=uid) hoặc sửa (/note/sent/:id).
// Trên cùng: [số thứ tự] [tên ghi chú] (số = ưu tiên giữa các ghi chú của người nhận; tạo mới mặc định đứng cuối).
// Thanh tiêu đề có avatar người nhận (MemberPicker, chạm để đổi người nhận — cả khi sửa: lưu thì ghi chú chuyển sang người mới, đứng cuối danh sách của họ);
// Sửa: FAB [upload] gộp các nội dung CHƯA XONG của các ghi chú khác (cùng người nhận) vào cuối ghi chú này (popup chọn nhiều, [Đóng] / [Chuyển]).
// ngay dưới thanh tiêu đề là "Gửi cho: …"; danh sách các thẻ nội dung tách rời (kéo ≡ / sửa số để đổi thứ tự, trượt trái để xoá, đang gõ thì gợi ý từ Thẻ ghi chú).
// Tạo mới có thể được ĐIỀN SẴN từ màn hình khác qua router state `prefill: { name, texts, returnTo }` (vd Thực đơn ăn dặm: nguyên liệu các ngày đã chọn); khi đó coi như đang có thay đổi chưa lưu,
// và nút ‹ / lưu xong đều quay về `returnTo` (màn hình đã mở form) thay vì danh sách ghi chú.
// Lưu xong quay về danh sách ghi chú; thẻ có nội dung mới được lưu vào Thẻ ghi chú để gợi ý lần sau. Sửa thì thẻ cũ giữ trạng thái đã xong.

// Ô số thứ tự + tên ghi chú: cùng kiểu với 1 hàng thẻ (ô số hẹp bên trái, ô nhập rộng bên phải)
const HEAD_CLASS = 'flex items-center gap-2 !p-3'
const NUMBER = '!px-0 !text-center'
const SKELETON_ROWS = 4

let seq = 0
const newKey = () => `new-${Date.now().toString(36)}-${++seq}`
const emptyRows = (): EditRow[] => [{ key: newKey(), text: '' }]
const clean = (text: string) => text.trim().replace(/\s+/g, ' ')

export function NoteFormPage() {
  const { loading } = useNote()
  const members = useMembers(useFamily().current?.familyId)
  const { id } = useParams()
  const note = useNoteDoc(id)
  // Tạo mới từ nội dung chưa xong của 1 ghi chú (?from=id)
  const [params] = useSearchParams()
  const fromId = id ? undefined : (params.get('from') ?? undefined)
  const source = useNoteDoc(fromId)
  // Gộp nội dung xong thì vẽ lại form từ dữ liệu mới (đổi key) và báo kết quả
  const [ver, setVer] = useState(0)
  const [flash, setFlash] = useState('')
  if (loading || !members || (id && note === undefined) || (fromId && source === undefined)) return <NoteFormPageSkeleton />
  if (id && !note) {
    return (
      <PageShell>
        <AppHeader title="Sửa ghi chú" backTo="/note/sent" />
        <GlassPanel className="space-y-3 text-center">
          <div className="flex h-12 justify-center">
            <Icon3D emoji="✍️" className="h-12 w-12" />
          </div>
          <p className="text-sm leading-5 text-white/70">Ghi chú này không còn (đã bị xoá).</p>
          <Link to="/note/sent" className="inline-block text-sm font-semibold text-fuchsia-200 underline">
            Về danh sách ghi chú
          </Link>
        </GlassPanel>
      </PageShell>
    )
  }
  return (
    <NoteForm
      key={`${id ?? `new-${fromId ?? ''}`}-${ver}`}
      members={members}
      note={note ?? null}
      source={source ?? null}
      flash={flash}
      onReload={(message) => {
        setFlash(message)
        setVer((v) => v + 1)
      }}
    />
  )
}

function NoteForm({
  members,
  note,
  source,
  flash,
  onReload,
}: {
  members: Member[]
  note: Note | null
  source: Note | null
  flash: string // thông báo sau khi gộp nội dung (form vừa vẽ lại)
  onReload: (message: string) => void
}) {
  const { actor, cards } = useNote()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const isNew = !note
  // Điền sẵn từ màn hình khác (chỉ khi tạo mới, không phải tạo từ ghi chú khác)
  const location = useLocation()
  const prefill = isNew && !source
    ? ((location.state as { prefill?: { name?: string; texts?: string[]; detectUnits?: boolean; returnTo?: string } } | null)?.prefill ?? null)
    : null
  // Bản đồ đơn vị đã nhớ trong Thẻ ghi chú (dùng ngay khỏi gọi AI lại)
  const unitByKey = cardUnitMap(cards)
  // Người nhận lúc mở: sửa thì theo ghi chú; tạo mới thì theo người đang chọn ở danh sách (?to=), không có thì chính mình
  // Mặc định là "Cả gia đình" (ghi chú chung)
  const allMembers = [ALL_MEMBER, ...members]
  const initialTo = note?.toUid ?? allMembers.find((m) => m.uid === (source?.toUid ?? params.get('to')))?.uid ?? ALL_MEMBER.uid
  // Người nhận đang chọn: đổi bằng avatar trên thanh tiêu đề (MemberPicker), bấm lưu mới ghi lại.
  // Tạo từ nội dung chưa xong (?from=) thì giữ người nhận của ghi chú cũ, không đổi được.
  const [toUid, setToUid] = useState(initialTo)
  const to = allMembers.find((m) => m.uid === toUid) ?? (note ? undefined : ALL_MEMBER)
  const toLabel = note && !to ? note.toName : recipientLabel(to, actor.uid)
  const back = prefill?.returnTo ?? `/note/sent?to=${note?.toUid ?? toUid}`
  // Ghi chú đang sửa được chuyển sang người nhận khác
  const changedTo = !!note && toUid !== note.toUid

  const [name, setName] = useState(note?.name ?? prefill?.name ?? '')
  // Số thứ tự người dùng đã sửa; null = mặc định (tạo mới: đứng cuối; sửa: giữ số hiện tại)
  const [position, setPosition] = useState<number | null>(null)
  // Sửa: các thẻ của ghi chú; tạo từ ghi chú khác: các thẻ chưa xong của ghi chú đó (key = id thẻ cũ, lúc lưu sẽ chuyển sang)
  const [rows, setRows] = useState<EditRow[]>(() => {
    if (prefill?.texts?.length) {
      return prefill.texts.map((text) => ({ key: newKey(), text, qty: '', unit: unitByKey.get(sameKey(text)) ?? '' }))
    }
    const initial = note ? note.items : (source?.items.filter((i) => !i.done) ?? [])
    return initial.length > 0
      ? initial.map((i) => ({ key: i.id, text: i.text, qty: i.qty ?? '', unit: i.unit ?? '' }))
      : emptyRows()
  })
  const [detectingUnits, setDetectingUnits] = useState(false)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  // Khi chuyển từ Thực đơn ăn dặm sang: gọi Gemini 1 lần duy nhất ngay từ đầu cho toàn bộ nguyên liệu chưa có đơn vị trong cache
  const prefillStarted = useRef(false)
  useEffect(() => {
    if (!prefill?.detectUnits || !prefill.texts?.length || prefillStarted.current) return
    prefillStarted.current = true
    const missing = prefill.texts.filter((t) => !unitByKey.has(sameKey(t)))
    if (missing.length === 0) return
    let alive = true
    setDetectingUnits(true)
    detectUnits(missing.map((text) => ({ text })))
      .then((found) => {
        if (!alive || Object.keys(found).length === 0) return
        setRows((list) =>
          list.map((r) => {
            if (cleanUnit(r.unit)) return r
            const u = found[sameKey(r.text)]
            return u ? { ...r, unit: u } : r
          }),
        )
      })
      .finally(() => {
        if (alive) setDetectingUnits(false)
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Có thay đổi chưa lưu: chấm đỏ trên nút lưu, rời màn hình thì hỏi lại (UnsavedGuard); Lưu ở hộp thoại = bấm nút lưu
  const dirty = useChanged({ name, position, toUid, rows: rows.map((r) => [r.key, r.text, r.qty ?? '', r.unit ?? '']) }) || !!prefill
  const leave = useUnsavedChanges(dirty && !saving, () => void save())

  // Các ghi chú hiện có của người nhận đang chọn: tạo mới / chuyển sang người khác thì tổng số tính cả ghi chú này (mặc định đứng cuối)
  const siblings = useNotesTo(toUid)
  // Các ghi chú của người nhận cũ (đánh số lại khi ghi chú này chuyển đi)
  const oldSiblings = useNotesTo(note?.toUid)
  const total = Math.max(1, (siblings?.length ?? 0) + (isNew || changedTo ? 1 : 0))
  const pos = Math.min(position ?? (note && !changedTo ? note.position : total), total)

  function pickRecipient(uid: string) {
    setToUid(uid)
    setPosition(null) // số thứ tự tính lại theo danh sách của người nhận mới
  }

  // Thẻ mới: thêm vào cuối, số thứ tự = tổng số thẻ tính cả thẻ vừa thêm
  function add() {
    const key = newKey()
    setRows((list) => [...list, { key, text: '' }])
    setFocusKey(key)
  }

  // Gợi ý: thẻ đã từng nhập có chứa chữ đang gõ (không phân biệt dấu / hoa thường), theo thứ tự ưu tiên;
  // bỏ thẻ đã có trong ghi chú này. Chưa gõ gì thì gợi ý các thẻ ưu tiên đầu tiên (kèm đơn vị đã nhớ nếu có).
  function suggest(key: string, text: string): SuggestItem[] {
    const used = new Set(rows.filter((r) => r.key !== key).map((r) => sameKey(r.text)))
    const q = foldKey(text)
    return cards
      .filter((c) => !used.has(sameKey(c.text)) && sameKey(c.text) !== sameKey(text) && foldKey(c.text).includes(q))
      .map((c) => ({ text: c.text, unit: c.unit }))
  }

  // Đổi tên sản phẩm: nếu đổi sang tên khác thì tự tra đơn vị đã nhớ trong Thẻ ghi chú (không giữ nhầm đơn vị của món cũ)
  function changeText(key: string, text: string) {
    setRows((list) =>
      list.map((r) => {
        if (r.key !== key) return r
        if (sameKey(r.text) === sameKey(text)) return { ...r, text }
        return { ...r, text, unit: unitByKey.get(sameKey(text)) ?? '' }
      }),
    )
  }

  function pickSuggest(key: string, item: SuggestItem) {
    setRows((list) =>
      list.map((r) => (r.key === key ? { ...r, text: item.text, unit: item.unit || unitByKey.get(sameKey(item.text)) || '' } : r)),
    )
  }

  // Trạng thái thẻ theo dữ liệu mới nhất của ghi chú (thẻ vừa thêm chưa lưu thì chưa có trạng thái)
  const itemById = new Map(note?.items.map((i) => [i.id, i]))
  function status(key: string) {
    const item = itemById.get(key)
    return item ? { done: item.done, byName: item.doneByName } : null
  }

  // Tạo ghi chú mới từ nội dung chưa xong: chỉ khi có cả thẻ đã xong và chưa xong (nếu không, ghi chú cũ sẽ trống hoặc không có gì để chuyển)
  // ---- Gộp nội dung chưa xong của các ghi chú khác (cùng người nhận) vào ghi chú này ----
  const [mergeOpen, setMergeOpen] = useState(false)
  const [merging, setMerging] = useState(false)
  const [notice, setNotice] = useState(flash)
  // Đã gộp xong, chờ dữ liệu mới của ghi chú về (transaction không cập nhật tạm ở máy) rồi vẽ lại form
  const waiting = useRef<{ items: NoteItem[]; message: string } | null>(null)
  const mergeCandidates = (oldSiblings ?? []).filter((n) => n.id !== note?.id && n.items.some((i) => !i.done))
  useEffect(() => {
    if (note && waiting.current && note.items !== waiting.current.items) onReload(waiting.current.message)
  }, [note, onReload])

  function openMerge() {
    setNotice('')
    if (dirty || changedTo) return setError('Bạn hãy lưu thay đổi của ghi chú này trước khi gộp nội dung từ ghi chú khác.')
    setError('')
    setMergeOpen(true)
  }

  async function merge(ids: string[]) {
    if (!note || !oldSiblings) return
    setMerging(true)
    try {
      const moved = await mergeIntoNote(
        note.id,
        ids,
        oldSiblings.map((n) => n.id),
        actor,
      )
      waiting.current = { items: note.items, message: `Đã chuyển ${moved.length} nội dung chưa xong từ ${ids.length} ghi chú vào ghi chú này.` }
      setMergeOpen(false)
    } catch (err) {
      console.error(err)
      setError(err instanceof Error && err.message.startsWith('Các ghi chú') ? err.message : 'Gộp nội dung thất bại. Vui lòng thử lại.')
      setMergeOpen(false)
    } finally {
      setMerging(false)
    }
  }

  const canSplit = !!note && note.items.some((i) => i.done) && note.items.some((i) => !i.done)
  function split() {
    if (!note) return
    const changed =
      clean(name) !== clean(note.name) ||
      rows.length !== note.items.length ||
      rows.some(
        (r, i) =>
          r.key !== note.items[i].id ||
          clean(r.text) !== clean(note.items[i].text) ||
          cleanQty(r.qty) !== cleanQty(note.items[i].qty) ||
          cleanUnit(r.unit) !== cleanUnit(note.items[i].unit),
      )
    if (changed) return setError('Bạn hãy lưu thay đổi của ghi chú này trước khi tạo ghi chú mới.')
    navigate(`/note/sent/new?from=${note.id}`)
  }

  async function save() {
    setError('')
    const title = clean(name)
    if (!title) return setError('Vui lòng nhập tên ghi chú.')
    // Bỏ thẻ trống và thẻ trùng nội dung trong cùng ghi chú
    const seen = new Set<string>()
    const kept = rows
      .map((r) => {
        const text = clean(r.text)
        const qty = cleanQty(r.qty)
        const unit = cleanUnit(r.unit) || (qty ? (unitByKey.get(sameKey(text)) ?? '') : '')
        return { key: r.key, text, qty, unit }
      })
      .filter((r) => {
        const k = sameKey(r.text)
        if (!k || seen.has(k)) return false
        seen.add(k)
        return true
      })
    if (kept.length === 0) return setError('Vui lòng nhập ít nhất 1 thẻ nội dung.')
    if (!siblings || (changedTo && !oldSiblings)) return setError('Đang tải danh sách ghi chú, vui lòng thử lại.')
    const ids = siblings.map((n) => n.id)
    setSaving(true)
    try {
      // Gọi Gemini ĐÚNG 1 LẦN trước khi lưu cho các mục có nhập số lượng mà chưa có đơn vị (trong form lẫn cache Thẻ ghi chú)
      const needAi = kept.filter((r) => hasQty(r.qty) && !r.unit)
      const aiUnits = needAi.length > 0 ? await detectUnits(needAi.map((r) => ({ text: r.text, qty: r.qty }))) : {}
      const resolved = kept.map((r) => {
        const unit = r.unit || aiUnits[sameKey(r.text)] || ''
        return {
          key: r.key,
          text: r.text,
          ...(r.qty ? { qty: r.qty } : {}),
          ...(unit ? { unit } : {}),
        }
      })

      if (note) {
        // Thẻ cũ giữ trạng thái đã xong (lấy theo dữ liệu mới nhất của ghi chú), thẻ mới chưa xong
        const old = new Map(note.items.map((i) => [i.id, i]))
        const items: NoteItem[] = resolved.map((r) => {
          const prev = old.get(r.key)
          return prev
            ? { ...prev, text: r.text, qty: r.qty, unit: r.unit }
            : { id: r.key, text: r.text, qty: r.qty, unit: r.unit, done: false, doneByName: '', money: [] }
        })
        await updateNote(
          note.id,
          title,
          items,
          actor,
          cards,
          ids,
          pos,
          {
            toUid,
            toName: to ? to.name || to.email : note.toName,
            fromUid: note.fromUid,
            fromName: note.fromName,
            oldIds: changedTo ? oldSiblings?.map((n) => n.id) : undefined,
          },
          { name: note.name, toUid: note.toUid, toName: note.toName, items: note.items },
        )
      } else if (source) {
        await moveItemsToNewNote(source.id, title, resolved, actor, cards, ids, pos)
      } else {
        const target = to ?? ALL_MEMBER
        await createNote(
          { uid: target.uid, name: target.name || target.email },
          title,
          resolved.map(({ text, qty, unit }) => ({ text, qty, unit })),
          actor,
          cards,
          ids,
          pos,
        )
      }
      leave(prefill?.returnTo ?? `/note/sent?to=${toUid}`)
    } catch (err) {
      console.error(err)
      setError(err instanceof Error && err.message.startsWith('Ghi chú') ? err.message : 'Lưu thất bại. Vui lòng thử lại.')
      setSaving(false)
    }
  }

  return (
    <PageShell>
      {/* Dòng phụ dưới tiêu đề: người nhận (+ số thẻ đã xong khi sửa) */}
      <AppHeader
        title={isNew ? 'Ghi chú mới' : 'Sửa ghi chú'}
        subtitle={`Gửi cho: ${toLabel}${note ? ` · ${note.items.filter((i) => i.done).length}/${note.items.length} thẻ đã xong` : source ? ` · Chuyển từ: ${noteTitle(source)}` : ''}`}
        backTo={back}
        right={source ? undefined : <MemberPicker members={members} value={toUid} me={actor.uid} onChange={pickRecipient} />}
      />
      <GlassPanel className={HEAD_CLASS}>
        <div className="w-12 shrink-0">
          <NumberField
            id="note-position"
            label="Số thứ tự của ghi chú"
            hideLabel
            className={NUMBER}
            value={pos}
            max={total}
            onChange={setPosition}
          />
        </div>
        <div className="min-w-0 flex-1">
          <TextField
            id="note-name"
            label="Tên ghi chú"
            hideLabel
            className="!px-3"
            placeholder="Tên ghi chú, ví dụ: Đi chợ"
            autoComplete="off"
            maxLength={MAX_TEXT}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      </GlassPanel>
      {error && <Alert type="error">{error}</Alert>}
      {notice && !error && <Alert type="success">{notice}</Alert>}
      <ScrollArea className={LIST_CLASS}>
        <EditableList
          rows={rows}
          idPrefix="note"
          placeholder="Ví dụ: Bí đao, Thịt bò..."
          focusKey={focusKey}
          showQty
          detectingUnits={detectingUnits}
          onReorder={setRows}
          onChange={changeText}
          onQtyChange={(key, qty) => setRows((list) => list.map((r) => (r.key === key ? { ...r, qty } : r)))}
          onUnitChange={(key, unit) => setRows((list) => list.map((r) => (r.key === key ? { ...r, unit } : r)))}
          onPickSuggest={pickSuggest}
          onDelete={(key) => setRows((list) => (list.length > 1 ? list.filter((r) => r.key !== key) : emptyRows()))}
          suggest={suggest}
          status={note ? status : undefined}
        />
      </ScrollArea>
      <FabGroup>
        {note && !source && <Fab icon="upload" label="Gộp nội dung chưa xong từ ghi chú khác vào ghi chú này" variant="secondary" onClick={openMerge} />}
        {canSplit && <Fab icon="copy" label="Tạo ghi chú mới từ nội dung chưa hoàn thành" variant="secondary" onClick={split} />}
        <Fab icon="add" label="Thêm thẻ" variant="secondary" onClick={add} />
        <Fab icon={isNew ? 'send' : 'save'} label={isNew ? 'Gửi ghi chú' : 'Lưu ghi chú'} loading={saving} onClick={save} dirty={dirty} />
      </FabGroup>
      {mergeOpen && <MergePopup notes={mergeCandidates} merging={merging} onClose={() => setMergeOpen(false)} onMerge={merge} />}
    </PageShell>
  )
}

// Popup chọn NHIỀU ghi chú (cùng người nhận, còn nội dung chưa xong) để chuyển nội dung chưa xong của chúng vào ghi chú đang sửa
function MergePopup({ notes, merging, onClose, onMerge }: { notes: Note[]; merging: boolean; onClose: () => void; onMerge: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([])
  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))
  const pendingCount = notes.filter((n) => picked.includes(n.id)).reduce((sum, n) => sum + n.items.filter((i) => !i.done).length, 0)

  return createPortal(
    // Vẽ ra document.body: không nằm trong GlassPanel (backdrop-blur làm position: fixed bị lệch)
    <div data-no-swipe className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-20 backdrop-blur-sm" onClick={() => !merging && onClose()}>
      <div
        role="dialog"
        aria-label="Gộp nội dung chưa xong từ ghi chú khác"
        className="w-full max-w-sm space-y-3 border border-white/20 bg-indigo-950/85 p-4 shadow-2xl shadow-black/50 backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-0.5 text-center">
          <h2 className="text-base leading-6 font-semibold">Gộp nội dung chưa xong</h2>
          <p className="text-xs leading-4 text-white/65">Chọn các ghi chú để chuyển nội dung chưa hoàn thành vào ghi chú này</p>
        </div>
        {notes.length === 0 ? (
          <p className="py-6 text-center text-sm leading-5 text-white/70">Không có ghi chú nào khác của người nhận này còn nội dung chưa hoàn thành.</p>
        ) : (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto overscroll-contain">
            {notes.map((n) => {
              const pending = n.items.filter((i) => !i.done)
              const on = picked.includes(n.id)
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(n.id)}
                  className={`flex w-full items-center gap-3 border px-3 py-2 text-left transition active:scale-[0.98] ${
                    on ? 'border-fuchsia-200/70 bg-fuchsia-400/25' : 'border-white/15 bg-white/5'
                  }`}
                >
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center border-2 ${on ? 'border-fuchsia-200 bg-fuchsia-400' : 'border-white/50'}`}>
                    {on && (
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#ffffff" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M5 12.5l4.5 4.5L19 7" />
                      </svg>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm leading-5 font-semibold">
                      {n.position ? `${n.position}. ` : ''}
                      {noteTitle(n)}
                    </span>
                    <span className="block truncate text-xs leading-4 text-white/65">
                      {pending.length} chưa xong: {noteText(pending)}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
        {/* 2 nút bằng nhau, cùng hàng */}
        <div className="grid grid-cols-2 gap-3">
          <Button variant="secondary" onClick={onClose} disabled={merging}>
            Đóng
          </Button>
          <Button variant="primary" onClick={() => onMerge(picked)} disabled={picked.length === 0} loading={merging}>
            {picked.length > 0 ? `Chuyển (${pendingCount})` : 'Chuyển'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function NoteFormPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle right={<MemberPickerSkeleton />} />
      <GlassPanel className={HEAD_CLASS}>
        <Skeleton className={`${SIZE.control} w-12 shrink-0`} />
        <Skeleton className={`${SIZE.control} min-w-0 flex-1`} />
      </GlassPanel>
      <ScrollArea className={`${LIST_CLASS} !overflow-hidden`}>
        <EditableListSkeleton rows={SKELETON_ROWS} showQty />
      </ScrollArea>
      <FabSkeleton count={2} />
    </PageShell>
  )
}
