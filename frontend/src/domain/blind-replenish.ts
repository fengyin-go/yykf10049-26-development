/**
 * 盲样插入 · 位置递补回执领域引擎
 * ------------------------------------------------------------------
 * 场景：同一批 B7（同版 V1）只有两个位置，1 号位 / 2 号位均被暂占；
 * 第三瓶 B7-03 加入候补，申请「留为待递补」并保留瓶号与原送检对象，
 * 系统出具「位置递补回执」。之后第一瓶退回 1 号位、第二瓶迟到的
 * 分样确认同时进入待办；递补与分样并发时只释放已经退回的 1 号位，
 * 2 号位仍属于原瓶。第三瓶持回执在平行样品确认分样，结果同步回
 * 盲样候补清单，最终可查到它「从无位置到拥有 1 号位」的完整轨迹。
 *
 * 硬性不变量：
 *  1. 还没得到位置的候补不得输掉原送检对象（瓶号 / 送检对象全程保留）；
 *  2. 同批同版的一个位置最多兑现给一瓶（奖励一次、不重复兑现）；
 *  3. 已分样确认的瓶仍按原位置送检，不能被递补挪走；
 *  4. 并发处理只释放真正退回的位置，未退回的位置归属不变；
 *  5. 旧操作重投（同一 requestId，或同一业务动作重复）返回原结果，
 *     不产生第二条回执 / 第二条平行记录 / 第二次兑现。
 *
 * 本文件是纯 TypeScript：不依赖 Vue、DOM 或路径别名，
 * 界面层（blind-replenish-store.ts）与 Node 场景校验脚本共用它。
 */

export const FEATURE_KEY = 'blind-replenish'
export const DEFAULT_BATCH = 'B7'
export const DEFAULT_VERSION = 'V1'
export const DEFAULT_CAPACITY = 2

export const WAITLIST_STATUS = ['待递补', '已递补', '分样已确认'] as const
export type WaitlistStatus = (typeof WAITLIST_STATUS)[number]

export const RECEIPT_STATUS = ['待使用', '已核销'] as const
export type ReceiptStatus = (typeof RECEIPT_STATUS)[number]

/** 瓶在位置流转中的阶段。 */
export type BottlePhase =
  | '暂占' // 正占用位置，分样尚未确认
  | '已递补' // 候补已兑现位置，分样尚未确认
  | '分样已确认' // 分样已确认，位置锁定为原位置
  | '已退位' // 原占瓶主动退回位置
  | '待递补' // 尚无位置的候补瓶

export type TodoKind = 'return_slot' | 'confirm_aliquot'
export type TodoStatus = '待办' | '已完成'

export type TraceType =
  | 'seed'
  | 'waitlist_applied'
  | 'receipt_issued'
  | 'todo_enqueued'
  | 'slot_returned'
  | 'position_awarded'
  | 'aliquot_confirmed'
  | 'parallel_synced'
  | 'todo_done'
  | 'reset'

export interface TraceEntry {
  seq: number
  at: string
  type: TraceType
  label: string
  detail?: string
  /** 轨迹里明确记录「位置从哪到哪」，用于回放无位置 -> 1 号位。 */
  positionBefore?: string | null
  positionAfter?: string | null
}

export interface SlotState {
  slotNo: string
  label: string
  holderBottleNo: string | null
  holderPhase: BottlePhase | null
  aliquotConfirmed: boolean
  /** 最近一次退回该位置的瓶号（审计用）。 */
  releasedByBottleNo: string | null
  releasedAt: string | null
}

export interface BottleRecord {
  bottleNo: string
  /** 原送检对象编号——候补拿到位置之前也不得丢失。 */
  submittedObject: string
  batch: string
  version: string
  /** 当前持有位置；退位后为空，但候补兑现记录在 WaitlistItem.position 留痕。 */
  slotNo: string | null
  phase: BottlePhase
  aliquotConfirmed: boolean
  /** 分样确认后锁定的原位置，递补流程不得移动它。 */
  lockedSlotNo: string | null
  createdAt: string
  updatedAt: string
}

export interface WaitlistItem {
  id: string
  bottleNo: string
  submittedObject: string
  batch: string
  version: string
  reason: string
  receiptNo: string
  status: WaitlistStatus
  /** 兑现到的位置；一旦兑现即留痕，不再改变（一瓶最多一次）。 */
  position: string | null
  aliquotConfirmed: boolean
  parallelNo: string | null
  parallelConfirmedAt: string | null
  appliedAt: string
  awardedAt: string | null
  awardCount: number
  trace: TraceEntry[]
}

export interface ReplenishReceipt {
  receiptNo: string
  bottleNo: string
  submittedObject: string
  batch: string
  version: string
  reason: string
  issuedAt: string
  status: ReceiptStatus
  parallelNo: string | null
  confirmedAt: string | null
}

export interface ParallelSampleRecord {
  parallelNo: string
  receiptNo: string
  bottleNo: string
  submittedObject: string
  batch: string
  version: string
  confirmedAt: string
  resultSummary: string
}

export interface TodoItem {
  id: string
  kind: TodoKind
  title: string
  bottleNo: string
  slotNo: string
  status: TodoStatus
  createdAt: string
  completedAt: string | null
}

export interface LedgerEvent {
  seq: number
  at: string
  type: TraceType
  message: string
  bottleNo?: string
  slotNo?: string
  requestId?: string
}

export interface OperationRecord {
  requestId: string
  command: string
  ok: boolean
  message: string
  data: unknown
  at: string
}

export interface BoardState {
  schemaVersion: 1
  batch: string
  version: string
  capacity: number
  slots: SlotState[]
  bottles: Record<string, BottleRecord>
  waitlist: WaitlistItem[]
  receipts: Record<string, ReplenishReceipt>
  parallels: Record<string, ParallelSampleRecord>
  todos: TodoItem[]
  events: LedgerEvent[]
  /** requestId -> 首次结果，同一请求重投直接返回原结果。 */
  operations: Record<string, OperationRecord>
  /** 业务事件幂等键（如 return-slot:B7:1:B7-01）-> 首次结果；旧操作重投同样返回原结果。 */
  businessOperations: Record<string, OperationRecord>
  seq: number
}

export interface CommandOutcome<T = unknown> {
  ok: boolean
  message: string
  data?: T
  /** 本次是幂等重放（同一 requestId 或同一业务动作的重复提交）。 */
  replayed?: boolean
}

export interface ApplyWaitlistInput {
  bottleNo: string
  submittedObject?: string
  batch?: string
  version?: string
  reason?: string
  requestId?: string
}

export interface ReturnSlotInput {
  slotNo?: string
  bottleNo?: string
  requestId?: string
}

export interface ConfirmAliquotInput {
  bottleNo?: string
  slotNo?: string
  todoId?: string
  requestId?: string
}

export interface ParallelConfirmInput {
  receiptNo?: string
  bottleNo?: string
  parallelNo?: string
  requestId?: string
}

export interface CompleteTodoInput {
  todoId: string
  requestId?: string
}

export interface EnqueueTodoInput {
  kind: TodoKind
  title?: string
  bottleNo: string
  slotNo: string
}

export interface SlotView extends SlotState {
  stateLabel: string
  canReturn: boolean
  canConfirmAliquot: boolean
}

export interface WaitlistView extends WaitlistItem {
  positionLabel: string
  journey: string
}

export interface BoardSnapshot {
  batch: string
  version: string
  capacity: number
  slots: SlotView[]
  bottles: BottleRecord[]
  waitlist: WaitlistView[]
  receipts: ReplenishReceipt[]
  parallels: ParallelSampleRecord[]
  todos: TodoItem[]
  events: LedgerEvent[]
  stats: {
    slotTotal: number
    slotOccupied: number
    slotConfirmed: number
    slotFree: number
    waitlistCount: number
    receiptPending: number
    todoPending: number
    parallelCount: number
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 界面 / 日志统一的时间格式（本地时区）。 */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
  )
}

export function slotLabel(slotNo: string): string {
  return `${slotNo}号位`
}

export function defaultFullReason(state: Pick<BoardState, 'batch' | 'version' | 'capacity' | 'slots'>): string {
  const occupied = state.slots
    .filter((slot) => slot.holderBottleNo)
    .map((slot) => slot.label)
    .join('、')
  const positions = occupied || Array.from({ length: state.capacity }, (_, i) => slotLabel(String(i + 1))).join('、')
  return (
    `同批 ${state.batch} 同版 ${state.version} 的 ${state.capacity} 个位置（${positions}）均被暂占，空位用尽；` +
    '申请留为待递补并保留瓶号与原送检对象，待位置退回后凭位置递补回执在平行样品重试分样。'
  )
}

/** 构造 B7 剧本的初始状态：两个位置都被第一瓶 / 第二瓶暂占，两条待办同时在列。 */
export function createSeedState(): BoardState {
  const tOccupy = '2026-12-04T09:00:00+08:00'
  const tTodo = '2026-12-04T09:05:00+08:00'

  const slots: SlotState[] = [
    {
      slotNo: '1',
      label: slotLabel('1'),
      holderBottleNo: 'B7-01',
      holderPhase: '暂占',
      aliquotConfirmed: false,
      releasedByBottleNo: null,
      releasedAt: null,
    },
    {
      slotNo: '2',
      label: slotLabel('2'),
      holderBottleNo: 'B7-02',
      holderPhase: '暂占',
      aliquotConfirmed: false,
      releasedByBottleNo: null,
      releasedAt: null,
    },
  ]

  const bottles: Record<string, BottleRecord> = {
    'B7-01': {
      bottleNo: 'B7-01',
      submittedObject: 'YSD-B7-01',
      batch: DEFAULT_BATCH,
      version: DEFAULT_VERSION,
      slotNo: '1',
      phase: '暂占',
      aliquotConfirmed: false,
      lockedSlotNo: null,
      createdAt: tOccupy,
      updatedAt: tOccupy,
    },
    'B7-02': {
      bottleNo: 'B7-02',
      submittedObject: 'YSD-B7-02',
      batch: DEFAULT_BATCH,
      version: DEFAULT_VERSION,
      slotNo: '2',
      phase: '暂占',
      aliquotConfirmed: false,
      lockedSlotNo: null,
      createdAt: tOccupy,
      updatedAt: tOccupy,
    },
  }

  const todos: TodoItem[] = [
    {
      id: 'todo-return-b701',
      kind: 'return_slot',
      title: '第一瓶 B7-01 申请退位：退回 1 号位',
      bottleNo: 'B7-01',
      slotNo: '1',
      status: '待办',
      createdAt: tTodo,
      completedAt: null,
    },
    {
      id: 'todo-confirm-b702',
      kind: 'confirm_aliquot',
      title: '第二瓶 B7-02 迟到的分样确认：2 号位',
      bottleNo: 'B7-02',
      slotNo: '2',
      status: '待办',
      createdAt: tTodo,
      completedAt: null,
    },
  ]

  const state: BoardState = {
    schemaVersion: 1,
    batch: DEFAULT_BATCH,
    version: DEFAULT_VERSION,
    capacity: DEFAULT_CAPACITY,
    slots,
    bottles,
    waitlist: [],
    receipts: {},
    parallels: {},
    todos,
    events: [],
    operations: {},
    businessOperations: {},
    seq: 0,
  }

  state.events.push(
    {
      seq: 1,
      at: tOccupy,
      type: 'seed',
      message: '批次 B7（版次 V1）开立：1 号位由第一瓶 B7-01 暂占，2 号位由第二瓶 B7-02 暂占，两个位置均未满确认',
      bottleNo: 'B7-01',
      slotNo: '1',
    },
    {
      seq: 2,
      at: tOccupy,
      type: 'seed',
      message: '第二瓶 B7-02 暂占 2 号位，分样确认尚未到达',
      bottleNo: 'B7-02',
      slotNo: '2',
    },
    {
      seq: 3,
      at: tTodo,
      type: 'todo_enqueued',
      message: '第一瓶 B7-01 的退位申请进入待办（拟退回 1 号位）',
      bottleNo: 'B7-01',
      slotNo: '1',
    },
    {
      seq: 4,
      at: tTodo,
      type: 'todo_enqueued',
      message: '第二瓶 B7-02 迟到的分样确认进入待办（仍对应 2 号位）',
      bottleNo: 'B7-02',
      slotNo: '2',
    },
  )
  state.seq = 4
  return state
}

/** 校验整盘状态是否满足全部业务不变量；返回违规说明列表（空数组即健康）。 */
export function verifyInvariants(state: BoardState): string[] {
  const errors: string[] = []

  for (const slot of state.slots) {
    if (slot.holderBottleNo) {
      const holder = state.bottles[slot.holderBottleNo]
      if (!holder) {
        errors.push(`${slot.label} 的持有瓶 ${slot.holderBottleNo} 不存在`)
        continue
      }
      if (holder.slotNo !== slot.slotNo && holder.phase !== '已退位') {
        errors.push(`位置归属不一致：${slot.label} 记为 ${holder.bottleNo}，但瓶档案位置为 ${String(holder.slotNo)}`)
      }
      if (slot.aliquotConfirmed && !holder.aliquotConfirmed) {
        errors.push(`${slot.label} 标记已确认但持有瓶 ${holder.bottleNo} 未确认分样`)
      }
    }
    const coHolders = state.slots.filter((other) => other.holderBottleNo && other.holderBottleNo === slot.holderBottleNo && slot.holderBottleNo)
    if (coHolders.length > 1) {
      errors.push(`瓶 ${slot.holderBottleNo} 同时占用多个位置：${coHolders.map((s) => s.label).join('、')}`)
    }
  }

  const awardKey = new Map<string, WaitlistItem>()
  for (const item of state.waitlist) {
    if (item.awardCount > 1) {
      errors.push(`候补瓶 ${item.bottleNo} 的位置兑现次数为 ${item.awardCount}，超过一次上限`)
    }
    if (item.position) {
      const key = `${item.batch}/${item.version}/${item.position}`
      const prior = awardKey.get(key)
      if (prior && prior.bottleNo !== item.bottleNo) {
        errors.push(`同批同版 ${item.position}号位 被兑现给多瓶：${prior.bottleNo} 与 ${item.bottleNo}`)
      }
      awardKey.set(key, item)
    }
    const receipt = state.receipts[item.receiptNo]
    if (!receipt) {
      errors.push(`候补瓶 ${item.bottleNo} 的回执 ${item.receiptNo} 不存在`)
    } else if (receipt.bottleNo !== item.bottleNo) {
      errors.push(`回执 ${item.receiptNo} 与候补瓶 ${item.bottleNo} 不匹配（回执属于 ${receipt.bottleNo}）`)
    }
    if (!item.submittedObject.trim()) {
      errors.push(`候补瓶 ${item.bottleNo} 丢失原送检对象`)
    }
  }

  for (const receipt of Object.values(state.receipts)) {
    const linked = state.waitlist.filter((w) => w.receiptNo === receipt.receiptNo)
    if (linked.length !== 1) {
      errors.push(`回执 ${receipt.receiptNo} 关联候补记录数为 ${linked.length}，应为 1`)
    }
    if (receipt.status === '已核销' && !receipt.parallelNo) {
      errors.push(`回执 ${receipt.receiptNo} 已核销但缺少平行样品编号`)
    }
  }

  for (const parallel of Object.values(state.parallels)) {
    const receipt = state.receipts[parallel.receiptNo]
    if (!receipt) errors.push(`平行样品 ${parallel.parallelNo} 引用的回执 ${parallel.receiptNo} 不存在`)
    if (receipt?.parallelNo && receipt.parallelNo !== parallel.parallelNo) {
      errors.push(`回执 ${parallel.receiptNo} 被多个平行样品引用：${receipt.parallelNo} 与 ${parallel.parallelNo}`)
    }
  }

  // 已确认瓶的锁定位置必须仍由该瓶持有，且没有被候补覆盖。
  for (const bottle of Object.values(state.bottles)) {
    if (bottle.aliquotConfirmed && bottle.lockedSlotNo) {
      const slot = state.slots.find((s) => s.slotNo === bottle.lockedSlotNo)
      if (!slot) {
        errors.push(`已确认瓶 ${bottle.bottleNo} 锁定的 ${slotLabel(bottle.lockedSlotNo)} 不存在`)
      } else if (slot.holderBottleNo !== bottle.bottleNo) {
        errors.push(`已分样确认的瓶 ${bottle.bottleNo} 被递补挪走：${slot.label} 现归属 ${String(slot.holderBottleNo)}`)
      }
    }
  }

  return errors
}

export function snapshotBoard(state: BoardState): BoardSnapshot {
  const slots: SlotView[] = state.slots.map((slot) => {
    const holder = slot.holderBottleNo ? state.bottles[slot.holderBottleNo] : undefined
    let stateLabel = '空闲'
    if (slot.holderBottleNo) {
      stateLabel = slot.aliquotConfirmed ? '分样已确认·原位送检' : slot.holderPhase === '已递补' ? '递补暂占' : '暂占'
    }
    return {
      ...clone(slot),
      stateLabel,
      // 只有未确认的暂占瓶可以走退位；已确认瓶禁止被递补流程挪走。
      canReturn: Boolean(slot.holderBottleNo && holder && !holder.aliquotConfirmed),
      canConfirmAliquot: Boolean(slot.holderBottleNo && holder && !holder.aliquotConfirmed),
    }
  })

  const waitlist: WaitlistView[] = state.waitlist.map((item) => ({
    ...clone(item),
    positionLabel: item.position ? slotLabel(item.position) : '无位置',
    journey: item.position
      ? `无位置 → ${slotLabel(item.position)}（回执 ${item.receiptNo}）`
      : `无位置（待递补，回执 ${item.receiptNo}）`,
  }))

  return {
    batch: state.batch,
    version: state.version,
    capacity: state.capacity,
    slots,
    bottles: clone(Object.values(state.bottles)),
    waitlist,
    receipts: clone(Object.values(state.receipts)),
    parallels: clone(Object.values(state.parallels)),
    todos: clone(state.todos),
    events: clone(state.events).slice(-80).reverse(),
    stats: {
      slotTotal: state.slots.length,
      slotOccupied: state.slots.filter((s) => s.holderBottleNo).length,
      slotConfirmed: state.slots.filter((s) => s.aliquotConfirmed).length,
      slotFree: state.slots.filter((s) => !s.holderBottleNo).length,
      waitlistCount: state.waitlist.length,
      receiptPending: Object.values(state.receipts).filter((r) => r.status === '待使用').length,
      todoPending: state.todos.filter((t) => t.status === '待办').length,
      parallelCount: Object.keys(state.parallels).length,
    },
  }
}

/**
 * 位置递补工作台引擎。所有写操作都经过同一套 requestId 幂等台账，
 * 并在状态层保证业务动作重复提交不会产生第二次效果。
 */
export class ReplenishEngine {
  state: BoardState
  private readonly clock: () => number

  constructor(state?: BoardState, options?: { clock?: () => number }) {
    this.clock = options?.clock ?? (() => Date.now())
    this.state = state ? clone(state) : createSeedState()
  }

  now(): string {
    return new Date(this.clock()).toISOString()
  }

  reset(): BoardState {
    this.state = createSeedState()
    return this.state
  }

  snapshot(): BoardSnapshot {
    return snapshotBoard(this.state)
  }

  /** 按 requestId 取首次操作结果（旧操作重投入口）。 */
  replayOperation(requestId: string): CommandOutcome | undefined {
    const record = this.state.operations[requestId]
    if (!record) return undefined
    return { ok: record.ok, message: record.message, data: clone(record.data), replayed: true }
  }

  listOperations(): OperationRecord[] {
    return clone(Object.values(this.state.operations).sort((a, b) => (a.at < b.at ? -1 : 1)))
  }

  private nextSeq(): number {
    this.state.seq += 1
    return this.state.seq
  }

  private trace(type: TraceType, label: string, extra?: Partial<TraceEntry>): TraceEntry {
    return { seq: this.nextSeq(), at: this.now(), type, label, ...extra }
  }

  private log(type: TraceType, message: string, extra?: Partial<LedgerEvent>): LedgerEvent {
    const event: LedgerEvent = { seq: this.nextSeq(), at: this.now(), type, message, ...extra }
    this.state.events.push(event)
    return event
  }

  /** 统一幂等包装：同一 requestId 或同一业务事件键的重投直接返回首次结果。 */
  private run<T>(
    command: string,
    requestId: string | undefined,
    fn: () => CommandOutcome<T>,
    businessKey?: string,
  ): CommandOutcome<T> {
    if (requestId) {
      const existing = this.state.operations[requestId]
      if (existing) {
        return { ok: existing.ok, message: existing.message, data: clone(existing.data) as T, replayed: true }
      }
    }
    if (businessKey) {
      const existingBusiness = this.state.businessOperations[businessKey]
      if (existingBusiness) {
        return {
          ok: existingBusiness.ok,
          message: existingBusiness.message,
          data: clone(existingBusiness.data) as T,
          replayed: true,
        }
      }
    }
    const outcome = fn()
    const record: OperationRecord = {
      requestId: requestId ?? businessKey ?? '',
      command,
      ok: outcome.ok,
      message: outcome.message,
      data: clone(outcome.data ?? null),
      at: this.now(),
    }
    if (requestId) {
      this.state.operations[requestId] = record
    }
    if (businessKey) {
      this.state.businessOperations[businessKey] = record
    }
    return outcome
  }

  // ---------------------------------------------------------------- 候补申请

  /**
   * 空位用尽续办入口：把新瓶留为「待递补」，保留瓶号与原送检对象，
   * 并出具带原因的位置递补回执。同批同版同瓶号重复申请返回原记录。
   */
  applyWaitlist(input: ApplyWaitlistInput): CommandOutcome<WaitlistItem> {
    const bottleNo = input.bottleNo?.trim()
    const batch = input.batch?.trim() || this.state.batch
    const version = input.version?.trim() || this.state.version
    const businessKey = bottleNo ? `apply-waitlist:${batch}:${version}:${bottleNo}` : undefined
    return this.run('applyWaitlist', input.requestId, () => this.doApplyWaitlist(input), businessKey)
  }

  private doApplyWaitlist(input: ApplyWaitlistInput): CommandOutcome<WaitlistItem> {
    const bottleNo = input.bottleNo?.trim()
    if (!bottleNo) {
      return { ok: false, message: '缺少瓶号：申请待递补必须保留瓶号，避免分样确认中断时丢瓶' }
    }
    const batch = input.batch?.trim() || this.state.batch
    const version = input.version?.trim() || this.state.version
    const reason = input.reason?.trim() || defaultFullReason({ ...this.state, batch, version })

    const existing = this.state.waitlist.find(
      (item) => item.bottleNo === bottleNo && item.batch === batch && item.version === version,
    )
    if (existing) {
      return {
        ok: true,
        replayed: true,
        message: `瓶号 ${bottleNo} 已在盲样候补清单（${existing.status}），位置递补回执 ${existing.receiptNo} 已出具，重复申请返回原回执`,
        data: clone(existing),
      }
    }

    const holdingSlot = this.state.slots.find((slot) => slot.holderBottleNo === bottleNo)
    if (holdingSlot) {
      return { ok: false, message: `瓶号 ${bottleNo} 已持有 ${holdingSlot.label}，不能再申请待递补` }
    }

    const at = this.now()
    const receiptNo = `HC-${batch}-${String(Object.keys(this.state.receipts).length + 1).padStart(3, '0')}`
    const submittedObject = input.submittedObject?.trim() || `YSD-${bottleNo}`
    const item: WaitlistItem = {
      id: `WL-${batch}-${version}-${bottleNo}`,
      bottleNo,
      submittedObject,
      batch,
      version,
      reason,
      receiptNo,
      status: '待递补',
      position: null,
      aliquotConfirmed: false,
      parallelNo: null,
      parallelConfirmedAt: null,
      appliedAt: at,
      awardedAt: null,
      awardCount: 0,
      trace: [],
    }
    const receipt: ReplenishReceipt = {
      receiptNo,
      bottleNo,
      submittedObject,
      batch,
      version,
      reason,
      issuedAt: at,
      status: '待使用',
      parallelNo: null,
      confirmedAt: null,
    }

    item.trace.push(
      this.trace('waitlist_applied', `加入盲样候补清单：申请留为待递补，保留瓶号 ${bottleNo} 与原送检对象 ${submittedObject}`, {
        positionBefore: null,
        positionAfter: null,
      }),
    )
    item.trace.push(
      this.trace('receipt_issued', `新增位置递补回执 ${receiptNo}，原因：${reason}`, {
        positionBefore: null,
        positionAfter: null,
      }),
    )

    this.state.waitlist.push(item)
    this.state.receipts[receiptNo] = receipt
    this.state.bottles[bottleNo] = {
      bottleNo,
      submittedObject,
      batch,
      version,
      slotNo: null,
      phase: '待递补',
      aliquotConfirmed: false,
      lockedSlotNo: null,
      createdAt: at,
      updatedAt: at,
    }
    this.log('waitlist_applied', `${bottleNo}（原送检对象 ${submittedObject}）在 ${batch}/${version} 空位用尽时留为待递补`, {
      bottleNo,
    })
    this.log('receipt_issued', `位置递补回执 ${receiptNo} 已出具，可凭以在平行样品重试分样`, { bottleNo })

    const errors = verifyInvariants(this.state)
    if (errors.length) throw new Error(`候补申请后状态违反不变量：${errors.join('；')}`)

    return {
      ok: true,
      message: `已为瓶号 ${bottleNo} 出具位置递补回执 ${receiptNo}：留为待递补并保留瓶号与原送检对象；位置退回后同批同版最多兑现一次`,
      data: clone(item),
    }
  }

  // ---------------------------------------------------------------- 退位 / 递补

  /** 退回指定位置（第一瓶退位）；释放后立即把同批同版队首候补兑现到该位置。 */
  returnSlot(input: ReturnSlotInput): CommandOutcome<{ slotNo: string; releasedBottleNo: string | null; awarded: WaitlistItem | null }> {
    const bottleNo = input.bottleNo?.trim()
    const slotNo = input.slotNo?.trim()
    const businessKey = bottleNo
      ? `return-slot:${this.state.batch}:${slotNo ?? 'auto'}:${bottleNo}`
      : slotNo
        ? `return-slot:${this.state.batch}:${slotNo}:current`
        : undefined
    return this.run('returnSlot', input.requestId, () => this.doReturnSlot(input), businessKey)
  }

  private resolveSlot(input: ReturnSlotInput): SlotState | CommandOutcome {
    const slotNo = input.slotNo?.trim()
    const bottleNo = input.bottleNo?.trim()
    let slot: SlotState | undefined
    if (slotNo) slot = this.state.slots.find((s) => s.slotNo === slotNo)
    if (!slot && bottleNo) slot = this.state.slots.find((s) => s.holderBottleNo === bottleNo)
    if (!slot) {
      return { ok: false, message: `没有找到${slotNo ? slotLabel(slotNo) : '指定位置'}，无法办理退位` }
    }
    if (slotNo && bottleNo && slot.holderBottleNo && slot.holderBottleNo !== bottleNo) {
      return { ok: false, message: `${slot.label} 当前归属 ${slot.holderBottleNo}，与申请退位的 ${bottleNo} 不一致` }
    }
    return slot
  }

  private doReturnSlot(input: ReturnSlotInput): CommandOutcome<{ slotNo: string; releasedBottleNo: string | null; awarded: WaitlistItem | null }> {
    const resolved = this.resolveSlot(input)
    if ('ok' in resolved && resolved.ok === false) return resolved as CommandOutcome<never>
    const slot = resolved as SlotState
    const at = this.now()

    // 已经退回的位置：重复退位直接返回当前结果，不重复释放、不重复兑现。
    if (!slot.holderBottleNo) {
      const awarded = this.state.waitlist.find((w) => w.position === slot.slotNo) ?? null
      return {
        ok: true,
        replayed: true,
        message: `${slot.label} 已是退回空位${awarded ? `，且已兑现给候补瓶 ${awarded.bottleNo}（回执 ${awarded.receiptNo}）` : '，暂无候补兑现'}；重复退位返回原结果`,
        data: { slotNo: slot.slotNo, releasedBottleNo: slot.releasedByBottleNo, awarded: awarded ? clone(awarded) : null },
      }
    }

    const releasedBottleNo = slot.holderBottleNo
    const bottle = this.state.bottles[releasedBottleNo]
    if (bottle?.aliquotConfirmed) {
      return {
        ok: false,
        message: `瓶号 ${releasedBottleNo} 已完成分样确认，仍按原位置 ${slot.label} 送检；已确认的瓶不能退位，也不能被递补挪走`,
      }
    }

    // 1) 只释放「真正退回」的这一个位置；其他位置（如 2 号位）归属原样不动。
    slot.holderBottleNo = null
    slot.holderPhase = null
    slot.aliquotConfirmed = false
    slot.releasedByBottleNo = releasedBottleNo
    slot.releasedAt = at

    if (bottle) {
      bottle.phase = '已退位'
      bottle.slotNo = null
      bottle.updatedAt = at
    }
    this.log('slot_returned', `${releasedBottleNo} 退位，${slot.label} 已退回释放；其他位置归属不变`, {
      bottleNo: releasedBottleNo,
      slotNo: slot.slotNo,
    })
    this.completeTodoByEvent('return_slot', releasedBottleNo, slot.slotNo, at)

    // 2) 递补兑现：同批同版、尚未拿到位置的队首候补，最多取得该位置一次。
    const awarded = this.promoteNext(slot, at)

    const errors = verifyInvariants(this.state)
    if (errors.length) throw new Error(`退位递补后状态违反不变量：${errors.join('；')}`)

    if (awarded) {
      return {
        ok: true,
        message: `已退回 ${slot.label}（${releasedBottleNo} 退位）；候补瓶 ${awarded.bottleNo} 凭回执 ${awarded.receiptNo} 递补取得 ${slot.label}，该位置同批同版最多兑现给此一瓶`,
        data: { slotNo: slot.slotNo, releasedBottleNo, awarded: clone(awarded) },
      }
    }
    return {
      ok: true,
      message: `已退回 ${slot.label}（${releasedBottleNo} 退位）；当前同批同版没有待递补瓶，位置留空`,
      data: { slotNo: slot.slotNo, releasedBottleNo, awarded: null },
    }
  }

  /** 把一个已释放位置兑现给队首、且从未取得位置的候补瓶。 */
  private promoteNext(slot: SlotState, at: string): WaitlistItem | null {
    const candidate = this.state.waitlist.find(
      (item) => item.batch === this.state.batch && item.version === this.state.version && item.position === null,
    )
    if (!candidate) return null

    candidate.position = slot.slotNo
    candidate.awardCount += 1
    candidate.awardedAt = candidate.awardedAt ?? at
    candidate.status = candidate.aliquotConfirmed ? '分样已确认' : '已递补'
    candidate.trace.push(
      this.trace('position_awarded', `位置递补兑现：无位置 → ${slot.label}（凭回执 ${candidate.receiptNo}，同批同版该位置最多兑现一次）`, {
        positionBefore: null,
        positionAfter: slot.slotNo,
      }),
    )

    slot.holderBottleNo = candidate.bottleNo
    slot.holderPhase = candidate.aliquotConfirmed ? '分样已确认' : '已递补'
    slot.aliquotConfirmed = candidate.aliquotConfirmed

    const bottle = this.state.bottles[candidate.bottleNo]
    if (bottle) {
      bottle.slotNo = slot.slotNo
      bottle.phase = candidate.aliquotConfirmed ? '分样已确认' : '已递补'
      bottle.aliquotConfirmed = candidate.aliquotConfirmed
      bottle.lockedSlotNo = candidate.aliquotConfirmed ? slot.slotNo : null
      bottle.updatedAt = at
    }

    this.log('position_awarded', `${candidate.bottleNo}（回执 ${candidate.receiptNo}）从无位置递补取得 ${slot.label}，兑现次数 ${candidate.awardCount}`, {
      bottleNo: candidate.bottleNo,
      slotNo: slot.slotNo,
    })
    return candidate
  }

  // ------------------------------------------------- 原瓶迟到的分样确认（待办）

  /** 受理原占瓶（第二瓶 B7-02）迟到的分样确认：位置不动，只锁定原位置。 */
  confirmBottleAliquot(input: ConfirmAliquotInput): CommandOutcome<BottleRecord> {
    const bottleNo = input.bottleNo?.trim()
    const businessKey = bottleNo
      ? `confirm-aliquot:${this.state.batch}:${bottleNo}`
      : input.todoId
        ? `confirm-aliquot-todo:${input.todoId.trim()}`
        : undefined
    return this.run('confirmBottleAliquot', input.requestId, () => this.doConfirmBottleAliquot(input), businessKey)
  }

  private doConfirmBottleAliquot(input: ConfirmAliquotInput): CommandOutcome<BottleRecord> {
    let bottleNo = input.bottleNo?.trim()
    let slotNo = input.slotNo?.trim()
    if (input.todoId) {
      const todo = this.state.todos.find((t) => t.id === input.todoId)
      if (!todo) return { ok: false, message: `没有找到待办 ${input.todoId}` }
      if (todo.kind !== 'confirm_aliquot') return { ok: false, message: `待办 ${todo.id} 不是分样确认事项` }
      bottleNo = todo.bottleNo
      slotNo = todo.slotNo
    }
    if (!bottleNo && slotNo) {
      const slot = this.state.slots.find((s) => s.slotNo === slotNo)
      bottleNo = slot?.holderBottleNo ?? undefined
    }
    if (!bottleNo) return { ok: false, message: '缺少瓶号或位置，无法办理分样确认' }

    const bottle = this.state.bottles[bottleNo]
    if (!bottle) return { ok: false, message: `没有找到瓶号 ${bottleNo} 的档案` }
    const slot = this.state.slots.find((s) => s.slotNo === (slotNo ?? bottle.slotNo))
    if (!slot) return { ok: false, message: `瓶号 ${bottleNo} 对应的位置不存在` }

    // 重复确认：返回原结果，不重复写事件。
    if (bottle.aliquotConfirmed) {
      return {
        ok: true,
        replayed: true,
        message: `瓶号 ${bottleNo} 的分样确认此前已完成，仍按原位置 ${slot.label} 送检；旧操作重投返回原结果`,
        data: clone(bottle),
      }
    }
    if (bottle.phase === '已退位' || !slot.holderBottleNo) {
      return { ok: false, message: `瓶号 ${bottleNo} 已退回 ${slot.label}，不能再受理分样确认` }
    }
    if (slot.holderBottleNo !== bottleNo) {
      return { ok: false, message: `${slot.label} 现归属 ${String(slot.holderBottleNo)}，瓶号 ${bottleNo} 的分样确认与该位置不符` }
    }

    const at = this.now()
    bottle.aliquotConfirmed = true
    bottle.phase = '分样已确认'
    bottle.lockedSlotNo = slot.slotNo
    bottle.updatedAt = at
    slot.aliquotConfirmed = true
    slot.holderPhase = '分样已确认'

    this.log(
      'aliquot_confirmed',
      `瓶号 ${bottleNo} 迟到的分样确认已受理：仍按原位置 ${slot.label} 送检，该位置不释放、不参与递补`,
      { bottleNo, slotNo: slot.slotNo },
    )
    this.completeTodoByEvent('confirm_aliquot', bottleNo, slot.slotNo, at)

    const errors = verifyInvariants(this.state)
    if (errors.length) throw new Error(`分样确认后状态违反不变量：${errors.join('；')}`)

    return {
      ok: true,
      message: `瓶号 ${bottleNo} 分样确认完成，仍按原位置 ${slot.label} 送检；已确认的瓶不会被递补挪走`,
      data: clone(bottle),
    }
  }

  // ------------------------------------------- 平行样品持回执确认分样并同步

  /**
   * 平行样品侧入口：持位置递补回执确认分样。
   * 成功后生成平行样品记录，并把分样结果同步到盲样候补清单；
   * 若候补瓶已兑现位置，该位置同步锁定为「分样已确认」。
   */
  confirmParallelAliquot(input: ParallelConfirmInput): CommandOutcome<ParallelSampleRecord> {
    const receiptNo = input.receiptNo?.trim()
    const bottleNo = input.bottleNo?.trim()
    const businessKey = receiptNo
      ? `parallel-confirm:${receiptNo}`
      : bottleNo
        ? `parallel-confirm-bottle:${this.state.batch}:${bottleNo}`
        : undefined
    return this.run('confirmParallelAliquot', input.requestId, () => this.doConfirmParallelAliquot(input), businessKey)
  }

  private resolveReceipt(input: ParallelConfirmInput): ReplenishReceipt | CommandOutcome {
    const receiptNo = input.receiptNo?.trim()
    const bottleNo = input.bottleNo?.trim()
    let receipt: ReplenishReceipt | undefined
    if (receiptNo) {
      receipt = this.state.receipts[receiptNo] ?? Object.values(this.state.receipts).find((r) => r.receiptNo.toLowerCase() === receiptNo.toLowerCase())
    }
    if (!receipt && bottleNo) {
      receipt = Object.values(this.state.receipts)
        .filter((r) => r.bottleNo === bottleNo)
        .sort((a, b) => (a.issuedAt < b.issuedAt ? 1 : -1))[0]
    }
    if (!receipt) {
      return { ok: false, message: '没有找到位置递补回执：请先在「盲样插入」为候补瓶申请回执，再到平行样品持回执确认分样' }
    }
    return receipt
  }

  private doConfirmParallelAliquot(input: ParallelConfirmInput): CommandOutcome<ParallelSampleRecord> {
    const resolved = this.resolveReceipt(input)
    if ('ok' in resolved && resolved.ok === false) return resolved as CommandOutcome<never>
    const receipt = resolved as ReplenishReceipt

    // 回执已核销：旧操作重投返回原平行样品结果，不新建记录。
    if (receipt.status === '已核销' && receipt.parallelNo) {
      const existing = this.state.parallels[receipt.parallelNo]
      if (existing) {
        return {
          ok: true,
          replayed: true,
          message: `回执 ${receipt.receiptNo} 已由平行样品 ${existing.parallelNo} 完成分样确认，分样结果已同步候补清单；旧操作重投返回原结果`,
          data: clone(existing),
        }
      }
    }

    const parallelNo = input.parallelNo?.trim() || `PL-${receipt.bottleNo}`
    if (this.state.parallels[parallelNo]) {
      const existing = this.state.parallels[parallelNo]
      return {
        ok: true,
        replayed: true,
        message: `平行样品 ${parallelNo} 的分样确认已存在（回执 ${existing.receiptNo}），重投返回原结果`,
        data: clone(existing),
      }
    }

    const item = this.state.waitlist.find((w) => w.receiptNo === receipt.receiptNo)
    if (!item) {
      return { ok: false, message: `回执 ${receipt.receiptNo} 未关联盲样候补清单记录，无法同步分样结果` }
    }

    const at = this.now()
    const parallel: ParallelSampleRecord = {
      parallelNo,
      receiptNo: receipt.receiptNo,
      bottleNo: receipt.bottleNo,
      submittedObject: receipt.submittedObject,
      batch: receipt.batch,
      version: receipt.version,
      confirmedAt: at,
      resultSummary: '分样已确认，结果已同步到盲样候补清单',
    }

    receipt.status = '已核销'
    receipt.parallelNo = parallelNo
    receipt.confirmedAt = at

    this.state.parallels[parallelNo] = parallel

    item.aliquotConfirmed = true
    item.parallelNo = parallelNo
    item.parallelConfirmedAt = at
    item.status = '分样已确认'
    item.trace.push(
      this.trace(
        'parallel_synced',
        `平行样品 ${parallelNo} 持回执 ${receipt.receiptNo} 确认分样，分样结果同步到盲样候补清单`,
        { positionBefore: item.position ?? null, positionAfter: item.position ?? null },
      ),
    )

    const bottle = this.state.bottles[item.bottleNo]
    if (bottle) {
      bottle.aliquotConfirmed = true
      bottle.updatedAt = at
      if (item.position) {
        // 已兑现位置：确认后按原位置送检并锁定，递补不得挪走。
        bottle.slotNo = item.position
        bottle.phase = '分样已确认'
        bottle.lockedSlotNo = item.position
        const slot = this.state.slots.find((s) => s.slotNo === item.position)
        if (slot && slot.holderBottleNo === item.bottleNo) {
          slot.aliquotConfirmed = true
          slot.holderPhase = '分样已确认'
        }
      } else {
        bottle.phase = '待递补'
      }
    }

    this.log(
      'parallel_synced',
      `平行样品 ${parallelNo} 凭回执 ${receipt.receiptNo} 确认 ${item.bottleNo} 的分样，结果同步候补清单${item.position ? `；该瓶已拥有 ${slotLabel(item.position)}` : '；该瓶仍在候补等待空位'}`,
      { bottleNo: item.bottleNo },
    )

    const errors = verifyInvariants(this.state)
    if (errors.length) throw new Error(`平行确认同步后状态违反不变量：${errors.join('；')}`)

    const positionText = item.position ? `，并已拥有 ${slotLabel(item.position)}（按原位置送检）` : '，尚未取得位置、继续保留候补资格'
    return {
      ok: true,
      message: `平行样品 ${parallelNo} 持回执 ${receipt.receiptNo} 完成分样确认，结果已同步到盲样候补清单：瓶号 ${item.bottleNo}${positionText}`,
      data: clone(parallel),
    }
  }

  // ---------------------------------------------------------------- 待办

  enqueueTodo(input: EnqueueTodoInput): TodoItem {
    const id = `todo-${input.kind}-${input.bottleNo}-${this.nextSeq()}`
    const todo: TodoItem = {
      id,
      kind: input.kind,
      title: input.title?.trim() || (input.kind === 'return_slot'
        ? `${input.bottleNo} 申请退位：退回 ${slotLabel(input.slotNo)}`
        : `${input.bottleNo} 的分样确认：${slotLabel(input.slotNo)}`),
      bottleNo: input.bottleNo,
      slotNo: input.slotNo,
      status: '待办',
      createdAt: this.now(),
      completedAt: null,
    }
    this.state.todos.push(todo)
    this.log('todo_enqueued', `待办进入队列：${todo.title}`, { bottleNo: input.bottleNo, slotNo: input.slotNo })
    return clone(todo)
  }

  completeTodo(input: CompleteTodoInput): CommandOutcome<{ todo: TodoItem; outcome: CommandOutcome }> {
    const businessKey = `complete-todo:${input.todoId.trim()}`
    return this.run<{ todo: TodoItem; outcome: CommandOutcome }>(
      'completeTodo',
      input.requestId,
      () => {
        const todo = this.state.todos.find((t) => t.id === input.todoId)
        if (!todo) return { ok: false, message: `没有找到待办 ${input.todoId}` }
        if (todo.status === '已完成') {
          return {
            ok: true,
            replayed: true,
            message: `待办「${todo.title}」此前已处理，重投返回原结果`,
            data: { todo: clone(todo), outcome: { ok: true, message: '已完成' } },
          }
        }
        const outcome =
          todo.kind === 'return_slot'
            ? this.doReturnSlot({ slotNo: todo.slotNo, bottleNo: todo.bottleNo })
            : this.doConfirmBottleAliquot({ todoId: todo.id })
        if (!outcome.ok) return { ok: false, message: outcome.message }

        todo.status = '已完成'
        todo.completedAt = this.now()
        this.log('todo_done', `待办已处理：${todo.title}`, { bottleNo: todo.bottleNo, slotNo: todo.slotNo })
        return { ok: true, message: outcome.message, data: { todo: clone(todo), outcome: clone(outcome) } }
      },
      businessKey,
    )
  }

  private completeTodoByEvent(kind: TodoKind, bottleNo: string, slotNo: string, at: string): void {
    for (const todo of this.state.todos) {
      if (todo.status !== '待办') continue
      if (todo.kind !== kind) continue
      if (todo.bottleNo === bottleNo && todo.slotNo === slotNo) {
        todo.status = '已完成'
        todo.completedAt = at
      }
    }
  }
}

/** 便于函数式调用的工厂。 */
export function createReplenishEngine(state?: BoardState, options?: { clock?: () => number }): ReplenishEngine {
  return new ReplenishEngine(state, options)
}
