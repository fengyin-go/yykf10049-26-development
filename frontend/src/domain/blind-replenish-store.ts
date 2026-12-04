/**
 * 位置递补工作台的 Vue 响应式存储（单例）。
 * - 领域规则全部在纯引擎 blind-replenish.ts 中，这里只负责持久化与界面刷新；
 * - 状态保存在独立 localStorage 键，刷新 / 重开浏览器仍在；
 * - 关键节点把 B7 瓶与平行样品同步成通用模块（blind / duplicate）的 EntryRow，
 *   让「分样结果同步到盲样候补清单 / 平行样品」在共享工作台表格里也可见；
 * - 任何写入后广播 field-sampler:data-changed，WorkbenchView 据此刷新通用表格。
 */
import { ref } from 'vue'

import { DATA_CHANGED_EVENT, listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  ReplenishEngine,
  type ApplyWaitlistInput,
  type BoardSnapshot,
  type CommandOutcome,
  type CompleteTodoInput,
  type ConfirmAliquotInput,
  type ParallelConfirmInput,
  type ReturnSlotInput,
  type BoardState,
} from './blind-replenish'

const STORAGE_KEY = 'field-sampler:blind-replenish-v1'

function persistEngine(engine: ReplenishEngine): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(engine.state))
    }
  } catch {
    // 隐私模式 / 存储满时退化为仅内存运行，不阻断操作。
  }
}

function loadEngine(): ReplenishEngine {
  if (typeof window === 'undefined' || !window.localStorage) {
    return new ReplenishEngine()
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const engine = new ReplenishEngine()
      persistEngine(engine)
      return engine
    }
    return new ReplenishEngine(JSON.parse(raw) as BoardState)
  } catch {
    const engine = new ReplenishEngine()
    persistEngine(engine)
    return engine
  }
}

export function createRequestId(prefix = 'op'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** 跨路由共享的引擎单例与界面快照。 */
export const replenishEngine = loadEngine()
export const board = ref<BoardSnapshot>(replenishEngine.snapshot())
export const lastOutcome = ref<CommandOutcome | null>(null)

export function refreshBoard(): void {
  board.value = replenishEngine.snapshot()
}

function broadcastDataChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }
}

function nextEntryId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

/** 按业务键 upsert 通用模块行，保证重复同步不产生重复记录。 */
function upsertEntryRow(
  moduleKey: 'blind' | 'duplicate',
  match: (row: EntryRow) => boolean,
  build: (id: number) => EntryRow,
): void {
  const rows = listRows(moduleKey)
  const index = rows.findIndex(match)
  if (index >= 0) {
    rows[index] = { ...rows[index], ...build(Number(rows[index].id) || 0) }
  } else {
    rows.push(build(nextEntryId(rows)))
  }
  saveRows(moduleKey, rows)
}

function removeManagedEntryRows(): void {
  const blindRows = listRows('blind').filter((row) => !String(row['盲样编号'] ?? '').startsWith('B7-'))
  saveRows('blind', blindRows)
  const duplicateRows = listRows('duplicate').filter(
    (row) => !String(row['平行编号'] ?? '').startsWith('PL-B7-'),
  )
  saveRows('duplicate', duplicateRows)
}

function genericBlindStatus(phase: string, aliquotConfirmed: boolean): { status: string; pending: boolean } {
  if (aliquotConfirmed || phase === '分样已确认') return { status: '已确认', pending: false }
  if (phase === '已退位') return { status: '已撤回', pending: false }
  return { status: '待确认', pending: true }
}

/** 把引擎中的 B7 瓶 / 候补 / 平行确认结果同步到通用 blind、duplicate 清单。 */
function syncEntryRows(): void {
  const snapshot = replenishEngine.snapshot()
  const waitlistByBottle = new Map(snapshot.waitlist.map((item) => [item.bottleNo, item]))
  const releasedSlotByBottle = new Map(
    snapshot.slots
      .filter((slot) => slot.releasedByBottleNo)
      .map((slot) => [slot.releasedByBottleNo as string, slot]),
  )

  for (const bottle of snapshot.bottles) {
    const waitItem = waitlistByBottle.get(bottle.bottleNo)
    let position = '未安排位置'
    if (bottle.slotNo) {
      position = `${bottle.slotNo}号位`
    } else if (waitItem?.position) {
      position = `${waitItem.position}号位`
    } else if (bottle.phase === '待递补') {
      position = '待递补（暂无位置）'
    } else if (bottle.phase === '已退位') {
      const released = releasedSlotByBottle.get(bottle.bottleNo)
      position = released ? `${released.label}（已退回）` : '位置已退回'
    }

    const receiptNo = waitItem?.receiptNo
    const notes: string[] = []
    if (receiptNo) notes.push(`位置递补回执 ${receiptNo}`)
    if (waitItem?.reason) notes.push(`候补原因：${waitItem.reason}`)
    if (waitItem?.parallelNo) notes.push(`平行样品 ${waitItem.parallelNo} 已确认分样并同步`)
    if (bottle.bottleNo === 'B7-01') notes.push('第一瓶办理退位，退回 1 号位')
    if (bottle.bottleNo === 'B7-02') notes.push('第二瓶迟到的分样确认已受理，仍按 2 号位送检')
    if (!notes.length) notes.push('B7 盲样位置流转记录')

    const { status, pending } = genericBlindStatus(bottle.phase, bottle.aliquotConfirmed)
    upsertEntryRow(
      'blind',
      (row) => String(row['盲样编号'] ?? '') === bottle.bottleNo,
      (id) => ({
        id,
        盲样编号: bottle.bottleNo,
        插入批次: `${bottle.batch}（版次 ${bottle.version}）`,
        插入位置: position,
        标准值: '',
        负责人: '质控员',
        附注: notes.join('；'),
        status,
        pending,
        abnormal: false,
      }),
    )
  }

  for (const parallel of snapshot.parallels) {
    upsertEntryRow(
      'duplicate',
      (row) => String(row['平行编号'] ?? '') === parallel.parallelNo,
      (id) => ({
        id,
        平行编号: parallel.parallelNo,
        原始样品: `${parallel.submittedObject}（瓶号 ${parallel.bottleNo}）`,
        采样比例: '1:1（盲样位置递补分样）',
        用途说明: `持位置递补回执 ${parallel.receiptNo} 确认分样`,
        负责人: '质控员',
        附注: `${parallel.resultSummary}；批次 ${parallel.batch}/${parallel.version}`,
        status: '已确认',
        pending: false,
        abnormal: false,
      }),
    )
  }
}

function commit<T>(outcome: CommandOutcome<T>, sync: boolean): CommandOutcome<T> {
  lastOutcome.value = outcome as CommandOutcome
  refreshBoard()
  persistEngine(replenishEngine)
  if (sync && outcome.ok) {
    syncEntryRows()
  }
  broadcastDataChanged()
  return outcome
}

/** 统一生成 requestId 的动作封装；传入 requestId 即用于重投同一旧操作。 */
export function applyWaitlistAction(
  input: Omit<ApplyWaitlistInput, 'requestId'> & { requestId?: string },
): CommandOutcome {
  return commit(
    replenishEngine.applyWaitlist({ ...input, requestId: input.requestId ?? createRequestId('apply-waitlist') }),
    true,
  )
}

export function returnSlotAction(
  input: Omit<ReturnSlotInput, 'requestId'> & { requestId?: string },
): CommandOutcome {
  return commit(
    replenishEngine.returnSlot({ ...input, requestId: input.requestId ?? createRequestId('return-slot') }),
    true,
  )
}

export function confirmBottleAliquotAction(
  input: Omit<ConfirmAliquotInput, 'requestId'> & { requestId?: string },
): CommandOutcome {
  return commit(
    replenishEngine.confirmBottleAliquot({
      ...input,
      requestId: input.requestId ?? createRequestId('confirm-aliquot'),
    }),
    true,
  )
}

export function confirmParallelAliquotAction(
  input: Omit<ParallelConfirmInput, 'requestId'> & { requestId?: string },
): CommandOutcome {
  return commit(
    replenishEngine.confirmParallelAliquot({
      ...input,
      requestId: input.requestId ?? createRequestId('parallel-confirm'),
    }),
    true,
  )
}

export function completeTodoAction(
  input: Omit<CompleteTodoInput, 'requestId'> & { requestId?: string },
): CommandOutcome {
  return commit(
    replenishEngine.completeTodo({ ...input, requestId: input.requestId ?? createRequestId('complete-todo') }),
    true,
  )
}

/** 一键跑完 B7 标准剧本（每步独立 requestId，已完成的步骤在引擎内幂等返回）。 */
export function runScenarioDemoAction(): CommandOutcome {
  const steps: CommandOutcome[] = []
  steps.push(
    applyWaitlistAction({
      bottleNo: 'B7-03',
      submittedObject: 'YSD-B7-03',
      reason: '同批 B7 同版 V1 的 1 号位、2 号位均被暂占，空位用尽；第三瓶申请留为待递补并保留瓶号，待位置退回后凭回执在平行样品重试分样。',
      requestId: 'demo-apply-b703',
    }),
  )
  steps.push(returnSlotAction({ slotNo: '1', bottleNo: 'B7-01', requestId: 'demo-return-b701' }))
  steps.push(completeTodoAction({ todoId: 'todo-confirm-b702', requestId: 'demo-confirm-b702' }))
  const receiptNo = replenishEngine.state.waitlist.find((item) => item.bottleNo === 'B7-03')?.receiptNo
  if (receiptNo) {
    steps.push(
      confirmParallelAliquotAction({ receiptNo, parallelNo: 'PL-B7-03', requestId: 'demo-parallel-b703' }),
    )
  }
  const failed = steps.find((step) => !step.ok)
  if (failed) return failed
  return { ok: true, message: 'B7 剧本已演练完成：第三瓶 B7-03 已凭回执确认分样并拥有 1 号位，2 号位仍属 B7-02' }
}

/** 重置 B7 演练场景：引擎回到开局，并清理本功能同步进通用表格的 B7 / PL-B7 行。 */
export function resetReplenishScenario(): CommandOutcome {
  replenishEngine.reset()
  lastOutcome.value = null
  refreshBoard()
  persistEngine(replenishEngine)
  removeManagedEntryRows()
  broadcastDataChanged()
  return { ok: true, message: '已重置为 B7 开局：1 号位 B7-01、2 号位 B7-02 均暂占，两条待办在列' }
}
