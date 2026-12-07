import { useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../components/AppHeader'
import { PageShell, ScrollArea } from '../components/PageShell'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { FAB_SPACE, Fab, FabGroup, FabSkeleton } from '../components/ui/Fab'
import { GlassPanel } from '../components/ui/GlassPanel'
import { Skeleton } from '../components/ui/Skeleton'
import { SIZE } from '../components/ui/sizes'
import { useUnsavedChanges } from '../components/UnsavedGuard'
import { useAuth } from '../contexts/AuthContext'
import { useFamily } from '../contexts/FamilyContext'
import {
  getPromptDef,
  MAX_CUSTOM_PROMPT,
  resetAiPrompt,
  saveAiPrompt,
  useFamilyAiPrompts,
  type AiPromptApp,
  type AiPromptDef,
  type SavedAiPrompt,
} from '../lib/aiPrompts'
import { clearFoodGroups } from './baby/data/review'
import { clearCardUnits } from './note/data/api'

// Màn hình xem / sửa 1 Prompt AI của gia đình (dùng chung cho mọi app con: /note/settings/prompt/:promptId, /baby/settings/prompt/:promptId...).
// - Chỉ CHỦ GIA ĐÌNH mới sửa / reset được (và xoá bộ nhớ đơn vị ở prompt note_unit); thành viên khác chỉ xem.
// - Chia rõ 3 khối: phần cố định mở đầu (🔒 khoá) -> phần quy ước cho phép sửa (textarea) -> phần cố định JSON + đầu vào (🔒 khoá).

export function AiPromptEditorPage({ app, backTo }: { app: AiPromptApp; backTo: string }) {
  const { promptId } = useParams()
  const { user } = useAuth()
  const { current } = useFamily()
  const savedMap = useFamilyAiPrompts(user?.uid)
  const def = getPromptDef(promptId)

  if (!current) return <Navigate to="/" replace />
  if (!def || def.app !== app) return <Navigate to={backTo} replace />
  if (!savedMap) return <AiPromptEditorPageSkeleton isOwner={current.role === 'owner'} />

  const saved = savedMap[def.id] ?? null
  return (
    <PromptEditor
      key={`${current.familyId}-${def.id}-${saved?.customBody ?? 'default'}`}
      def={def}
      saved={saved}
      isOwner={current.role === 'owner'}
      actorName={user?.displayName ?? ''}
      backTo={backTo}
    />
  )
}

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 shrink-0 text-white/60"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="11" width="14" height="10" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

function PromptEditor({
  def,
  saved,
  isOwner,
  actorName,
  backTo,
}: {
  def: AiPromptDef
  saved: SavedAiPrompt | null
  isOwner: boolean
  actorName: string
  backTo: string
}) {
  const initialBody = saved?.customBody ?? def.defaultBody
  const [body, setBody] = useState(initialBody)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [clearingCache, setClearingCache] = useState(false)
  const [askReset, setAskReset] = useState(false)
  const [askClearCache, setAskClearCache] = useState(false)
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  const isCustom = !!saved
  const dirty = isOwner && body.trim() !== initialBody.trim()
  const canReset = isOwner && (isCustom || body.trim() !== def.defaultBody.trim())

  useUnsavedChanges(dirty && !saving && !resetting, () => void handleSave())

  async function handleSave() {
    if (!isOwner) return
    setMessage(null)
    const trimmed = body.trim()
    if (!trimmed) {
      return setMessage({ type: 'error', text: 'Nội dung quy ước không được để trống. Hãy bấm nút đặt lại nếu muốn về mặc định.' })
    }
    setSaving(true)
    try {
      await saveAiPrompt(def.id, trimmed, actorName)
      setBody(trimmed)
      setMessage({
        type: 'success',
        text: trimmed === def.defaultBody.trim() ? 'Đã lưu (khớp bản mặc định).' : 'Đã lưu prompt tuỳ chỉnh cho cả gia đình.',
      })
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: 'Lưu thất bại. Vui lòng thử lại.' })
    } finally {
      setSaving(false)
    }
  }

  async function handleReset() {
    if (!isOwner) return
    setMessage(null)
    setResetting(true)
    try {
      if (isCustom) await resetAiPrompt(def.id)
      setBody(def.defaultBody)
      setAskReset(false)
      setMessage({ type: 'success', text: 'Đã đặt lại prompt về mặc định.' })
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: 'Đặt lại thất bại. Vui lòng thử lại.' })
      setAskReset(false)
    } finally {
      setResetting(false)
    }
  }

  async function handleClearCache() {
    if (!isOwner) return
    setMessage(null)
    setClearingCache(true)
    try {
      if (def.id === 'note_unit') {
        const count = await clearCardUnits()
        setAskClearCache(false)
        setMessage({
          type: 'success',
          text:
            count > 0
              ? `Đã xoá đơn vị đã lưu của ${count} thẻ ghi chú. Lần tới AI sẽ xác định lại theo prompt hiện tại.`
              : 'Hiện chưa có thẻ ghi chú nào lưu đơn vị tính.',
        })
      } else if (def.id === 'baby_food_classify') {
        await clearFoodGroups()
        setAskClearCache(false)
        setMessage({
          type: 'success',
          text: 'Đã xoá bộ nhớ phân loại thực phẩm WHO. Lần đánh giá tuần tới AI sẽ phân loại lại theo quy tắc hiện tại.',
        })
      }
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: 'Xoá bộ nhớ thất bại. Vui lòng thử lại.' })
      setAskClearCache(false)
    } finally {
      setClearingCache(false)
    }
  }

  const hasCacheReset = isOwner && (def.id === 'note_unit' || def.id === 'baby_food_classify')
  const cacheButtonLabel = def.id === 'baby_food_classify' ? 'Xoá bộ nhớ phân loại thực phẩm' : 'Xoá bộ nhớ đơn vị đã lưu'

  const subtitle = isOwner
    ? isCustom
      ? 'Đã tuỳ chỉnh · chung cả gia đình'
      : 'Đang dùng mặc định · chung cả gia đình'
    : 'Chỉ xem · chỉ chủ gia đình được sửa'

  return (
    <PageShell>
      <AppHeader title={def.title} subtitle={subtitle} backTo={backTo} />
      {message && <Alert type={message.type}>{message.text}</Alert>}

      <ScrollArea className={`space-y-3 ${isOwner ? FAB_SPACE : 'pb-4'}`}>
        {/* Khối 1: phần mở đầu cố định (khoá) */}
        <GlassPanel className="space-y-1.5 !bg-white/5 !p-3.5">
          <div className="flex items-center gap-1.5 text-xs leading-4 font-semibold text-white/60">
            <LockIcon />
            <span>Phần mở đầu cố định (không sửa)</span>
          </div>
          <p className="text-xs leading-5 whitespace-pre-wrap text-white/65">{def.lockedBefore}</p>
        </GlassPanel>

        {/* Khối 2: phần quy ước cho phép sửa (chủ gia đình) hoặc chỉ xem (thành viên) */}
        <GlassPanel className="space-y-2 !p-3.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="ai-prompt-body" className="text-sm leading-5 font-semibold text-white">
              {isOwner ? 'Quy ước tuỳ chỉnh của gia đình' : 'Quy ước đang áp dụng (chỉ xem)'}
            </label>
            <span className="text-xs leading-4 text-white/55 tabular-nums">
              {body.length}/{MAX_CUSTOM_PROMPT}
            </span>
          </div>
          <textarea
            id="ai-prompt-body"
            rows={10}
            readOnly={!isOwner}
            maxLength={MAX_CUSTOM_PROMPT}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Nhập quy ước của gia đình..."
            // text-base (16px) tránh Safari trên iPhone tự phóng to khi chạm vào ô nhập
            className={`w-full resize-y border px-3 py-2.5 text-base leading-6 text-white placeholder-white/40 outline-none transition ${
              isOwner
                ? 'border-white/25 bg-white/10 focus:border-fuchsia-300 focus:bg-white/15 focus:ring-2 focus:ring-fuchsia-400/40'
                : 'border-white/15 bg-white/5 text-white/80'
            }`}
          />
          {saved?.updatedByName && (
            <p className="text-xs leading-4 text-white/50">Cập nhật lần cuối bởi {saved.updatedByName}.</p>
          )}
        </GlassPanel>

        {/* Khối 3: phần định dạng trả về JSON + dữ liệu đầu vào cố định (khoá) */}
        <GlassPanel className="space-y-2 !bg-white/5 !p-3.5">
          <div className="flex items-center gap-1.5 text-xs leading-4 font-semibold text-white/60">
            <LockIcon />
            <span>Phần định dạng & dữ liệu bắt buộc (không sửa)</span>
          </div>
          <p className="text-xs leading-5 whitespace-pre-wrap text-white/65">{def.lockedAfter}</p>
          <p className="border-t border-white/10 pt-2 text-xs leading-5 whitespace-pre-wrap text-white/50">{def.inputPreview}</p>
        </GlassPanel>

        {/* Ghi chú bổ sung & nút xoá bộ nhớ cache (cho prompt có lưu cache) */}
        {def.extraNote && (
          <GlassPanel className="space-y-3 !p-3.5">
            <p className="text-xs leading-5 text-white/70">{def.extraNote}</p>
            {hasCacheReset && (
              <Button
                variant="secondary"
                loading={clearingCache}
                disabled={saving || resetting}
                onClick={() => setAskClearCache(true)}
              >
                {cacheButtonLabel}
              </Button>
            )}
          </GlassPanel>
        )}
      </ScrollArea>

      {isOwner && (
        <FabGroup>
          <Fab
            icon="undo"
            label="Đặt lại prompt về mặc định"
            variant="secondary"
            loading={resetting}
            disabled={!canReset || saving || clearingCache}
            onClick={() => setAskReset(true)}
          />
          <Fab
            icon="save"
            label="Lưu prompt tuỳ chỉnh"
            loading={saving}
            disabled={resetting || clearingCache}
            dirty={dirty}
            onClick={() => void handleSave()}
          />
        </FabGroup>
      )}

      {askReset && (
        <ConfirmDialog
          title="Đặt lại về mặc định?"
          confirmLabel="Đặt lại"
          danger
          loading={resetting}
          onCancel={() => setAskReset(false)}
          onConfirm={() => void handleReset()}
        >
          Nội dung tuỳ chỉnh của gia đình cho prompt <b className="text-white">{def.title}</b> sẽ quay về bản mặc định ban đầu.
        </ConfirmDialog>
      )}

      {askClearCache && (
        <ConfirmDialog
          title={def.id === 'baby_food_classify' ? 'Xoá bộ nhớ phân loại thực phẩm?' : 'Xoá bộ nhớ đơn vị đã lưu?'}
          confirmLabel="Xoá bộ nhớ"
          danger
          loading={clearingCache}
          onCancel={() => setAskClearCache(false)}
          onConfirm={() => void handleClearCache()}
        >
          {def.id === 'baby_food_classify' ? (
            <>
              Xoá bảng phân loại nhóm thực phẩm WHO đã lưu của gia đình để lần đánh giá tới AI phân loại lại theo quy tắc hiện tại?
            </>
          ) : (
            <>
              Xoá toàn bộ đơn vị tính đã nhớ trên các <b className="text-white">Thẻ ghi chú</b> (giữ nguyên tên thẻ và thứ tự gợi ý) để các lần sau AI áp dụng quy ước mới?
            </>
          )}
        </ConfirmDialog>
      )}
    </PageShell>
  )
}

export function AiPromptEditorPageSkeleton({ isOwner = true }: { isOwner?: boolean }) {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <ScrollArea className="space-y-3 !overflow-hidden">
        <GlassPanel className="space-y-2 !p-3.5">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-10 w-full" />
        </GlassPanel>
        <GlassPanel className="space-y-2 !p-3.5">
          <div className="flex items-center justify-between">
            <Skeleton className={`${SIZE.label} w-48`} />
            <Skeleton className="h-4 w-14" />
          </div>
          <Skeleton className="h-60 w-full" />
        </GlassPanel>
        <GlassPanel className="space-y-2 !p-3.5">
          <Skeleton className="h-4 w-52" />
          <Skeleton className="h-14 w-full" />
        </GlassPanel>
      </ScrollArea>
      {isOwner && <FabSkeleton count={2} />}
    </PageShell>
  )
}
