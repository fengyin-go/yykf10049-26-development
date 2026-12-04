<template>
  <section class="replenish-panel" data-testid="blind-replenish-board">
    <header class="rp-head">
      <div>
        <h3>位置递补回执 · 空位用尽续办</h3>
        <p class="rp-sub">
          同批同版位置全部暂占时，新瓶不再丢失：申请留为「待递补」并保留瓶号与原送检对象，系统出具
          <strong>位置递补回执</strong>；位置退回后同批同版一个位置最多兑现一瓶，持回执到
          <RouterLink to="/duplicate" class="rp-link">平行样品</RouterLink>
          确认分样，结果同步回本候补清单。
        </p>
      </div>
      <div class="rp-head-actions">
        <button class="btn primary" data-testid="run-scenario-demo" type="button" @click="runDemo">
          一键演练 B7 剧本
        </button>
        <button class="btn ghost" data-testid="replenish-reset" type="button" @click="onReset">
          重置 B7 场景
        </button>
      </div>
    </header>

    <p
      v-if="message"
      class="rp-message"
      :class="messageOk ? 'ok' : 'bad'"
      data-testid="replenish-message"
      role="status"
    >
      {{ message }}
    </p>

    <!-- 位置看板：B7 / V1，两个位置 -->
    <div class="rp-board-meta" data-testid="board-meta">
      <span class="rp-chip">批次 {{ board.batch }}</span>
      <span class="rp-chip">版次 {{ board.version }}</span>
      <span class="rp-chip">位置 {{ board.stats.slotOccupied }}/{{ board.stats.slotTotal }} 占用</span>
      <span class="rp-chip">已确认 {{ board.stats.slotConfirmed }}</span>
      <span class="rp-chip">候补 {{ board.stats.waitlistCount }}</span>
      <span class="rp-chip">待办 {{ board.stats.todoPending }}</span>
      <button
        class="btn linklike"
        data-testid="replay-last"
        type="button"
        :disabled="!lastOp"
        @click="replayLast"
      >
        重投上一操作（幂等返回原结果）
      </button>
    </div>

    <div class="slot-grid">
      <article
        v-for="slot in board.slots"
        :key="slot.slotNo"
        class="slot-card"
        :class="{ confirmed: slot.aliquotConfirmed, free: !slot.holderBottleNo }"
        :data-testid="`slot-${slot.slotNo}`"
        :data-slot-state="slot.stateLabel"
      >
        <div class="slot-card-head">
          <span class="slot-no" :data-testid="`slot-${slot.slotNo}-label`">{{ slot.label }}</span>
          <span class="slot-badge" :class="slot.aliquotConfirmed ? 'badge-confirmed' : slot.holderBottleNo ? 'badge-hold' : 'badge-free'">
            {{ slot.stateLabel }}
          </span>
        </div>
        <template v-if="slot.holderBottleNo">
          <dl class="slot-info">
            <dt>持有瓶号</dt>
            <dd :data-testid="`slot-${slot.slotNo}-holder`">{{ slot.holderBottleNo }}</dd>
            <dt>原送检对象</dt>
            <dd>{{ bottleOf(slot.holderBottleNo)?.submittedObject ?? '—' }}</dd>
            <dt>分样状态</dt>
            <dd>{{ slot.aliquotConfirmed ? '已分样确认，按原位置送检（锁定）' : '暂占中，分样待确认' }}</dd>
            <dt v-if="slot.releasedByBottleNo">最近退回</dt>
            <dd v-if="slot.releasedByBottleNo">{{ slot.releasedByBottleNo }} 已于 {{ formatTime(slot.releasedAt) }} 退位</dd>
          </dl>
          <div class="slot-actions">
            <button
              v-if="slot.canReturn"
              class="btn"
              :data-testid="`return-slot-${slot.slotNo}`"
              type="button"
              @click="onReturnSlot(slot.slotNo, slot.holderBottleNo!)"
            >
              退回{{ slot.label }}（退位）
            </button>
            <button
              v-if="slot.canConfirmAliquot"
              class="btn primary"
              :data-testid="`confirm-aliquot-${slot.holderBottleNo}`"
              type="button"
              @click="onConfirmAliquot(slot.holderBottleNo!)"
            >
              受理分样确认
            </button>
            <span v-else-if="slot.aliquotConfirmed" class="rp-locked" :data-testid="`slot-${slot.slotNo}-locked`">
              🔒 已确认原位锁定，递补不可挪走
            </span>
          </div>
        </template>
        <template v-else>
          <p class="slot-empty" :data-testid="`slot-${slot.slotNo}-empty`">
            空位{{ slot.releasedByBottleNo ? `（${slot.releasedByBottleNo} 已退回）` : '' }}，
            等待同批同版候补递补兑现
          </p>
        </template>
      </article>
    </div>

    <div class="rp-columns">
      <!-- 待办队列：第一瓶退位 / 第二瓶迟到分样确认同时进入 -->
      <section class="rp-card" data-testid="todo-queue">
        <h4>待办队列（退位与迟到分样确认）</h4>
        <ul class="todo-list">
          <li
            v-for="todo in board.todos"
            :key="todo.id"
            class="todo-item"
            :class="{ done: todo.status === '已完成' }"
            :data-testid="`todo-${todo.id}`"
            :data-todo-status="todo.status"
          >
            <div class="todo-main">
              <span class="todo-kind">{{ todo.kind === 'return_slot' ? '位置退位' : '分样确认' }}</span>
              <span class="todo-title">{{ todo.title }}</span>
              <span class="todo-time">{{ formatTime(todo.createdAt) }}{{ todo.completedAt ? ` · 完成于 ${formatTime(todo.completedAt)}` : '' }}</span>
            </div>
            <button
              v-if="todo.status === '待办'"
              class="btn primary"
              :data-testid="`todo-action-${todo.id}`"
              type="button"
              @click="onCompleteTodo(todo.id)"
            >
              处理待办
            </button>
            <span v-else class="todo-done-tag" :data-testid="`todo-done-${todo.id}`">已完成</span>
          </li>
        </ul>
      </section>

      <!-- 空位用尽续办入口：登记第三瓶并申请回执 -->
      <section class="rp-card" data-testid="waitlist-apply">
        <h4>空位用尽 · 加入候补并申请递补回执</h4>
        <form class="apply-form" @submit.prevent="onApply">
          <label>
            <span>瓶号（必须保留）</span>
            <input v-model="bottleNoDraft" data-testid="replenish-bottle-no" placeholder="例如 B7-03" />
          </label>
          <label>
            <span>原送检对象编号</span>
            <input v-model="objectDraft" data-testid="replenish-submitted-object" placeholder="例如 YSD-B7-03" />
          </label>
          <label class="apply-reason">
            <span>回执原因（说明为何续办、之后可在平行样品重试）</span>
            <textarea v-model="reasonDraft" rows="3" data-testid="replenish-reason"></textarea>
          </label>
          <div class="apply-actions">
            <button class="btn primary" data-testid="apply-waitlist" type="submit">
              申请留为待递补并出具回执
            </button>
            <button class="btn" data-testid="quick-add-third" type="button" @click="onQuickAddThird">
              快速加入第三瓶 B7-03
            </button>
          </div>
        </form>
      </section>
    </div>

    <!-- 位置递补回执台账 -->
    <section class="rp-card" data-testid="receipt-list">
      <h4>位置递补回执</h4>
      <p v-if="!board.receipts.length" class="rp-empty-text">暂无回执：两个位置均被暂占时，为第三瓶申请待递补即会生成回执。</p>
      <div class="receipt-grid">
        <article
          v-for="receipt in board.receipts"
          :key="receipt.receiptNo"
          class="receipt-card"
          :class="{ used: receipt.status === '已核销' }"
          :data-testid="`receipt-${receipt.receiptNo}`"
        >
          <div class="receipt-head">
            <strong data-testid="receipt-no">{{ receipt.receiptNo }}</strong>
            <span class="rp-badge" :class="receipt.status === '待使用' ? 'badge-hold' : 'badge-confirmed'">
              {{ receipt.status }}
            </span>
          </div>
          <dl class="receipt-info">
            <dt>候补瓶号</dt>
            <dd>{{ receipt.bottleNo }}（原送检对象 {{ receipt.submittedObject }}）</dd>
            <dt>批次版次</dt>
            <dd>{{ receipt.batch }} / {{ receipt.version }}</dd>
            <dt>出具时间</dt>
            <dd>{{ formatTime(receipt.issuedAt) }}</dd>
            <dt>原因</dt>
            <dd class="receipt-reason">{{ receipt.reason }}</dd>
            <dt v-if="receipt.parallelNo">平行确认</dt>
            <dd v-if="receipt.parallelNo">{{ receipt.parallelNo }} · {{ formatTime(receipt.confirmedAt) }} 已同步</dd>
          </dl>
          <RouterLink v-if="receipt.status === '待使用'" to="/duplicate" class="btn rp-goto" data-testid="goto-duplicate">
            持本回执到平行样品确认分样 →
          </RouterLink>
        </article>
      </div>
    </section>

    <!-- 盲样候补清单 + 每瓶完整轨迹 -->
    <section class="rp-card" data-testid="waitlist-list">
      <h4>盲样候补清单（含位置递补轨迹）</h4>
      <p v-if="!board.waitlist.length" class="rp-empty-text">
        候补清单为空。还没得到位置的候补会一直保留瓶号与原送检对象，直到位置退回兑现或在平行样品完成分样确认。
      </p>
      <article
        v-for="item in board.waitlist"
        :key="item.id"
        class="wait-card"
        :data-testid="`waitlist-row-${item.bottleNo}`"
        :data-wait-status="item.status"
      >
        <header class="wait-head">
          <strong class="wait-bottle" :data-testid="`waitlist-bottle-${item.bottleNo}`">{{ item.bottleNo }}</strong>
          <span class="rp-badge" :class="waitBadgeClass(item.status)">{{ item.status }}</span>
          <span class="wait-position" :data-testid="`waitlist-position-${item.bottleNo}`">
            位置：{{ item.positionLabel }}
          </span>
          <span class="wait-receipt">回执 {{ item.receiptNo }}</span>
          <span class="wait-journey" :data-testid="`journey-${item.bottleNo}`">{{ item.journey }}</span>
        </header>
        <p class="wait-meta">
          原送检对象：{{ item.submittedObject }} · 批次版次：{{ item.batch }}/{{ item.version }} ·
          申请时间：{{ formatTime(item.appliedAt) }}<template v-if="item.awardedAt"> · 兑现时间：{{ formatTime(item.awardedAt) }}</template>
          <template v-if="item.parallelNo"> · 平行样品 {{ item.parallelNo }} 已确认分样</template>
        </p>
        <ol class="trace-list" :data-testid="`waitlist-trace-${item.bottleNo}`">
          <li
            v-for="trace in item.trace"
            :key="trace.seq"
            class="trace-item"
            :class="`trace-${trace.type}`"
            :data-testid="`trace-${item.bottleNo}-${trace.seq}`"
          >
            <span class="trace-time">{{ formatTime(trace.at) }}</span>
            <span class="trace-dot"></span>
            <span class="trace-label">{{ trace.label }}</span>
          </li>
        </ol>
      </article>
    </section>

    <!-- 全局流转台账 -->
    <section class="rp-card" data-testid="event-ledger">
      <h4>位置流转台账（最近 {{ board.events.length }} 条）</h4>
      <ul class="ledger-list">
        <li v-for="event in board.events.slice(0, 12)" :key="event.seq" :data-testid="`ledger-${event.seq}`">
          <span class="ledger-time">{{ formatTime(event.at) }}</span>
          <span class="ledger-type">{{ event.type }}</span>
          <span class="ledger-msg">{{ event.message }}</span>
        </li>
      </ul>
    </section>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import {
  applyWaitlistAction,
  board,
  completeTodoAction,
  confirmBottleAliquotAction,
  createRequestId,
  resetReplenishScenario,
  returnSlotAction,
  runScenarioDemoAction,
  replenishEngine,
} from '@/domain/blind-replenish-store'
import { defaultFullReason, formatTime, type CommandOutcome } from '@/domain/blind-replenish'

type LastOpKind = 'apply' | 'return' | 'confirmAliquot' | 'todo'
interface LastOp {
  label: string
  kind: LastOpKind
  requestId: string
  payload: Record<string, string>
}

const bottleNoDraft = ref('B7-03')
const objectDraft = ref('YSD-B7-03')
const reasonDraft = ref(defaultFullReason(replenishEngine.state))
const message = ref('')
const messageOk = ref(true)
const lastOp = ref<LastOp | null>(null)

function bottleOf(bottleNo: string) {
  return board.value.bottles.find((bottle) => bottle.bottleNo === bottleNo)
}

function waitBadgeClass(status: string): string {
  if (status === '分样已确认') return 'badge-confirmed'
  if (status === '已递补') return 'badge-awarded'
  return 'badge-hold'
}

function showOutcome(outcome: CommandOutcome, label: string, op?: Omit<LastOp, 'label'>): void {
  messageOk.value = outcome.ok
  message.value = outcome.message + (outcome.replayed ? '（幂等重放，返回原结果，未重复生效）' : '')
  if (op) lastOp.value = { label, ...op }
  if (!outcome.ok) {
    // 失败信息也保留在页脚，便于操作人修正。
    console.warn(`[位置递补] ${label} 失败：`, outcome.message)
  }
}

function onApply(): void {
  const bottleNo = bottleNoDraft.value.trim()
  if (!bottleNo) {
    messageOk.value = false
    message.value = '缺少瓶号：申请待递补必须保留瓶号'
    return
  }
  const requestId = createRequestId('apply-waitlist')
  const payload = {
    bottleNo,
    submittedObject: objectDraft.value.trim(),
    reason: reasonDraft.value.trim(),
  }
  try {
    const outcome = applyWaitlistAction({ ...payload, requestId })
    showOutcome(outcome, '申请待递补', { kind: 'apply', requestId, payload })
    if (outcome.ok) {
      // 成功后保留瓶号便于连续登记下一瓶，清空对象 / 原因回到默认说明。
      objectDraft.value = ''
      reasonDraft.value = defaultFullReason(replenishEngine.state)
    }
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '申请待递补失败'
  }
}

function onQuickAddThird(): void {
  bottleNoDraft.value = 'B7-03'
  objectDraft.value = 'YSD-B7-03'
  reasonDraft.value = defaultFullReason(replenishEngine.state)
  onApply()
}

function onReturnSlot(slotNo: string, bottleNo: string): void {
  const requestId = createRequestId('return-slot')
  const payload = { slotNo, bottleNo }
  try {
    const outcome = returnSlotAction({ ...payload, requestId })
    showOutcome(outcome, `退回 ${slotNo}号位`, { kind: 'return', requestId, payload })
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '退位失败'
  }
}

function onConfirmAliquot(bottleNo: string): void {
  const requestId = createRequestId('confirm-aliquot')
  const payload = { bottleNo }
  try {
    const outcome = confirmBottleAliquotAction({ ...payload, requestId })
    showOutcome(outcome, `确认 ${bottleNo} 分样`, { kind: 'confirmAliquot', requestId, payload })
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '分样确认失败'
  }
}

function onCompleteTodo(todoId: string): void {
  const requestId = createRequestId('complete-todo')
  const payload = { todoId }
  try {
    const outcome = completeTodoAction({ ...payload, requestId })
    showOutcome(outcome, `处理待办 ${todoId}`, { kind: 'todo', requestId, payload })
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '待办处理失败'
  }
}

function replayLast(): void {
  const op = lastOp.value
  if (!op) return
  try {
    let outcome: CommandOutcome
    if (op.kind === 'apply') {
      outcome = applyWaitlistAction({
        bottleNo: op.payload.bottleNo ?? '',
        submittedObject: op.payload.submittedObject || undefined,
        reason: op.payload.reason || undefined,
        requestId: op.requestId,
      })
    } else if (op.kind === 'return') {
      outcome = returnSlotAction({
        slotNo: op.payload.slotNo,
        bottleNo: op.payload.bottleNo,
        requestId: op.requestId,
      })
    } else if (op.kind === 'confirmAliquot') {
      outcome = confirmBottleAliquotAction({ bottleNo: op.payload.bottleNo, requestId: op.requestId })
    } else {
      outcome = completeTodoAction({ todoId: op.payload.todoId, requestId: op.requestId })
    }
    showOutcome(outcome, `${op.label}（重投）`)
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '重投失败'
  }
}

function runDemo(): void {
  try {
    const outcome = runScenarioDemoAction()
    messageOk.value = outcome.ok
    message.value = outcome.message
    lastOp.value = null
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '剧本演练失败'
  }
}

function onReset(): void {
  const outcome = resetReplenishScenario()
  bottleNoDraft.value = 'B7-03'
  objectDraft.value = 'YSD-B7-03'
  reasonDraft.value = defaultFullReason(replenishEngine.state)
  lastOp.value = null
  messageOk.value = outcome.ok
  message.value = outcome.message
}
</script>

<style scoped>
.replenish-panel {
  margin: 18px 0 26px;
  padding: 18px;
  background: #fff;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
}
.rp-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  flex-wrap: wrap;
}
.rp-head h3 {
  margin: 0 0 6px;
  font-size: 19px;
  color: #163e32;
}
.rp-sub {
  margin: 0;
  max-width: 860px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--muted, #50665e);
}
.rp-link {
  color: #175849;
  font-weight: 700;
}
.rp-head-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.rp-message {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.6;
}
.rp-message.ok {
  background: #e8f3ec;
  border: 1px solid #b9d8c4;
  color: #1d5c3a;
}
.rp-message.bad {
  background: #fdecea;
  border: 1px solid #f3b9b2;
  color: #b42318;
}
.rp-board-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin: 14px 0;
}
.rp-chip {
  font-size: 12px;
  background: #e6ede7;
  color: #344e40;
  border-radius: 999px;
  padding: 3px 10px;
}
.btn.linklike {
  border: none;
  background: none;
  color: #175849;
  text-decoration: underline;
  min-height: auto;
  padding: 2px 6px;
  margin-left: auto;
  font-size: 12px;
  cursor: pointer;
}
.btn.linklike:disabled {
  color: #9aa8a1;
  cursor: not-allowed;
  text-decoration: none;
}
.slot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 12px;
}
.slot-card {
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 10px;
  padding: 14px;
  background: #fbfdfb;
}
.slot-card.confirmed {
  border-color: #9cc7ad;
  background: #f2f9f4;
}
.slot-card.free {
  border-style: dashed;
  background: #f7f8f7;
}
.slot-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.slot-no {
  font-size: 17px;
  font-weight: 800;
  color: #163e32;
}
.slot-badge,
.rp-badge {
  font-size: 12px;
  border-radius: 999px;
  padding: 2px 10px;
  white-space: nowrap;
}
.badge-hold {
  background: #fff3e0;
  color: #9a5b06;
  border: 1px solid #f0d2a3;
}
.badge-confirmed {
  background: #e3f2e8;
  color: #1d5c3a;
  border: 1px solid #b9d8c4;
}
.badge-awarded {
  background: #e7eefb;
  color: #234a9c;
  border: 1px solid #c3d4f2;
}
.badge-free {
  background: #eef1ef;
  color: #50665e;
  border: 1px solid #d3ddd7;
}
.slot-info,
.receipt-info {
  display: grid;
  grid-template-columns: 92px 1fr;
  gap: 4px 10px;
  margin: 0 0 10px;
  font-size: 12.5px;
}
.slot-info dt,
.receipt-info dt {
  color: var(--muted, #50665e);
}
.slot-info dd,
.receipt-info dd {
  margin: 0;
  color: #1f2937;
  word-break: break-word;
}
.slot-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
.rp-locked {
  font-size: 12px;
  color: #1d5c3a;
}
.slot-empty {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--muted, #50665e);
  line-height: 1.7;
}
.rp-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  gap: 12px;
  margin-top: 14px;
}
.rp-card {
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 10px;
  padding: 14px 16px;
  margin-top: 14px;
  background: #fff;
}
.rp-columns .rp-card {
  margin-top: 0;
}
.rp-card h4 {
  margin: 0 0 10px;
  font-size: 15px;
  color: #163e32;
}
.rp-empty-text {
  margin: 0;
  font-size: 13px;
  color: var(--muted, #50665e);
  line-height: 1.7;
}
.todo-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.todo-item {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: center;
  border: 1px solid #e2e8e4;
  border-radius: 8px;
  padding: 10px;
  background: #fbfdfb;
}
.todo-item.done {
  opacity: 0.68;
  background: #f4f6f4;
}
.todo-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.todo-kind {
  align-self: flex-start;
  font-size: 11px;
  background: #173c32;
  color: #eaf3ec;
  border-radius: 4px;
  padding: 1px 7px;
}
.todo-title {
  font-size: 13px;
  font-weight: 600;
  color: #1f2937;
}
.todo-time {
  font-size: 11.5px;
  color: var(--muted, #50665e);
}
.todo-done-tag {
  font-size: 12px;
  color: #1d5c3a;
  white-space: nowrap;
}
.apply-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.apply-form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted, #50665e);
}
.apply-form input,
.apply-form textarea {
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px;
  resize: vertical;
}
.apply-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.receipt-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 12px;
}
.receipt-card {
  border: 1px solid #c3d4f2;
  border-radius: 10px;
  padding: 12px 14px;
  background: #f7f9ff;
}
.receipt-card.used {
  border-color: #b9d8c4;
  background: #f4faf6;
}
.receipt-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.receipt-head strong {
  font-family: 'IBM Plex Mono', monospace;
  color: #234a9c;
}
.receipt-reason {
  line-height: 1.6;
}
.rp-goto {
  display: inline-block;
  margin-top: 6px;
  text-decoration: none;
  font-size: 13px;
}
.wait-card {
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 12px;
  background: #fbfdfb;
}
.wait-card:last-child {
  margin-bottom: 0;
}
.wait-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
}
.wait-bottle {
  font-size: 15px;
  color: #163e32;
}
.wait-position {
  font-size: 13px;
  font-weight: 700;
  color: #234a9c;
}
.wait-receipt {
  font-size: 12px;
  font-family: 'IBM Plex Mono', monospace;
  color: var(--muted, #50665e);
}
.wait-journey {
  width: 100%;
  font-size: 13px;
  font-weight: 700;
  color: #1d5c3a;
  background: #e8f3ec;
  border-radius: 6px;
  padding: 6px 10px;
}
.wait-meta {
  margin: 8px 0;
  font-size: 12.5px;
  color: var(--muted, #50665e);
  line-height: 1.7;
}
.trace-list {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
  border-left: 2px solid #d7e2db;
}
.trace-item {
  position: relative;
  display: grid;
  grid-template-columns: 150px 14px 1fr;
  gap: 8px;
  align-items: baseline;
  padding: 5px 0 5px 12px;
  font-size: 12.5px;
  line-height: 1.6;
}
.trace-time {
  color: var(--muted, #50665e);
  font-family: 'IBM Plex Mono', monospace;
  font-size: 11.5px;
}
.trace-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #9eafa4;
  justify-self: center;
  align-self: center;
}
.trace-position_awarded .trace-dot {
  background: #175849;
  box-shadow: 0 0 0 3px #cfe6d8;
}
.trace-position_awarded .trace-label {
  font-weight: 700;
  color: #163e32;
}
.trace-parallel_synced .trace-dot {
  background: #234a9c;
}
.trace-receipt_issued .trace-dot {
  background: #b07d2b;
}
.ledger-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ledger-list li {
  display: grid;
  grid-template-columns: 150px 130px 1fr;
  gap: 10px;
  font-size: 12.5px;
  padding: 5px 0;
  border-bottom: 1px dashed #e2e8e4;
  line-height: 1.6;
}
.ledger-time {
  color: var(--muted, #50665e);
  font-family: 'IBM Plex Mono', monospace;
  font-size: 11.5px;
}
.ledger-type {
  color: #175849;
  font-family: 'IBM Plex Mono', monospace;
  font-size: 11.5px;
}
.ledger-msg {
  color: #1f2937;
}
@media (max-width: 900px) {
  .rp-columns {
    grid-template-columns: 1fr;
  }
  .btn.linklike {
    margin-left: 0;
  }
  .trace-item,
  .ledger-list li {
    grid-template-columns: 1fr;
    gap: 2px;
  }
  .trace-dot {
    display: none;
  }
}
</style>
