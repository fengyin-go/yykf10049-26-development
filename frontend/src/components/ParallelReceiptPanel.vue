<template>
  <section class="parallel-receipt-panel" data-testid="parallel-receipt-board">
    <header class="pr-head">
      <div>
        <h3>凭位置递补回执确认分样</h3>
        <p class="pr-sub">
          平行样品持盲样插入出具的<strong>位置递补回执</strong>办理分样确认；确认结果立即同步到
          <RouterLink to="/blind" class="pr-link">盲样候补清单</RouterLink>
          。已确认的瓶仍按兑现的原位置送检，不会被递补挪走；同一回执重复提交返回原结果。
        </p>
      </div>
    </header>

    <p
      v-if="message"
      class="pr-message"
      :class="messageOk ? 'ok' : 'bad'"
      data-testid="parallel-message"
      role="status"
    >
      {{ message }}
    </p>

    <div class="pr-card" data-testid="parallel-confirm-form">
      <form class="pr-form" @submit.prevent="onConfirm">
        <label class="pr-field pr-field-wide">
          <span>位置递补回执编号</span>
          <input
            v-model="receiptNoDraft"
            data-testid="receipt-no-input"
            placeholder="例如 HC-B7-001（可从下方回执列表选择）"
          />
        </label>
        <label class="pr-field">
          <span>平行编号（留空自动生成 PL-瓶号）</span>
          <input v-model="parallelNoDraft" data-testid="parallel-no-input" placeholder="例如 PL-B7-03" />
        </label>
        <div class="pr-form-actions">
          <button class="btn primary" data-testid="parallel-confirm" type="submit">
            确认分样并同步盲样候补清单
          </button>
        </div>
      </form>

      <label class="pr-select-row">
        <span>从有效回执选择：</span>
        <select
          v-model="selectedReceipt"
          data-testid="receipt-select"
          @change="onSelectReceipt"
        >
          <option value="" disabled>请选择位置递补回执</option>
          <option
            v-for="receipt in board.receipts"
            :key="receipt.receiptNo"
            :value="receipt.receiptNo"
            :data-testid="`receipt-option-${receipt.receiptNo}`"
          >
            {{ receipt.receiptNo }}｜瓶号 {{ receipt.bottleNo }}｜{{ receipt.status }}
          </option>
        </select>
      </label>
    </div>

    <section class="pr-card" data-testid="parallel-receipt-list">
      <h4>可用于分样确认的回执</h4>
      <p v-if="!board.receipts.length" class="pr-empty">
        还没有位置递补回执。请先到
        <RouterLink to="/blind" class="pr-link">盲样插入</RouterLink>
        ，在两个位置均暂占时为第三瓶申请待递补。
      </p>
      <ul class="pr-receipts">
        <li
          v-for="receipt in board.receipts"
          :key="receipt.receiptNo"
          class="pr-receipt"
          :class="{ used: receipt.status === '已核销' }"
          :data-testid="`parallel-receipt-${receipt.receiptNo}`"
        >
          <div class="pr-receipt-main">
            <strong data-testid="parallel-receipt-no">{{ receipt.receiptNo }}</strong>
            <span class="pr-badge" :class="receipt.status === '待使用' ? 'badge-hold' : 'badge-confirmed'">
              {{ receipt.status }}
            </span>
            <span class="pr-receipt-meta">
              瓶号 {{ receipt.bottleNo }}｜原送检对象 {{ receipt.submittedObject }}｜{{ receipt.batch }}/{{ receipt.version }}
            </span>
            <span class="pr-receipt-reason">原因：{{ receipt.reason }}</span>
            <span v-if="receipt.parallelNo" class="pr-receipt-synced" :data-testid="`receipt-synced-${receipt.receiptNo}`">
              已由平行样品 {{ receipt.parallelNo }} 确认并同步（{{ formatTime(receipt.confirmedAt) }}）
            </span>
          </div>
          <button
            v-if="receipt.status === '待使用'"
            class="btn primary"
            :data-testid="`parallel-confirm-${receipt.receiptNo}`"
            type="button"
            @click="onConfirmReceipt(receipt.receiptNo)"
          >
            持回执确认分样
          </button>
          <button
            v-else
            class="btn"
            :data-testid="`parallel-replay-${receipt.receiptNo}`"
            type="button"
            @click="onConfirmReceipt(receipt.receiptNo)"
          >
            重投确认（返回原结果）
          </button>
        </li>
      </ul>
    </section>

    <section class="pr-card" data-testid="parallel-sync-list">
      <h4>分样结果 → 盲样候补清单同步状态</h4>
      <p v-if="!syncedItems.length" class="pr-empty">
        暂无同步记录。持回执完成分样确认后，这里会显示候补瓶从无位置到兑现位置的同步结果。
      </p>
      <table v-else class="data-table pr-sync-table">
        <thead>
          <tr>
            <th>瓶号</th>
            <th>原送检对象</th>
            <th>回执编号</th>
            <th>平行编号</th>
            <th>候补状态</th>
            <th>位置</th>
            <th>轨迹</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in syncedItems" :key="item.id" :data-testid="`sync-row-${item.bottleNo}`">
            <td>{{ item.bottleNo }}</td>
            <td>{{ item.submittedObject }}</td>
            <td>{{ item.receiptNo }}</td>
            <td>{{ item.parallelNo ?? '—' }}</td>
            <td>{{ item.status }}</td>
            <td :data-testid="`sync-position-${item.bottleNo}`">{{ item.positionLabel }}</td>
            <td>{{ item.journey }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  board,
  confirmParallelAliquotAction,
  createRequestId,
} from '@/domain/blind-replenish-store'
import { formatTime, type CommandOutcome } from '@/domain/blind-replenish'

const firstPendingReceipt = board.value.receipts.find((receipt) => receipt.status === '待使用')
const receiptNoDraft = ref(firstPendingReceipt?.receiptNo ?? board.value.receipts[0]?.receiptNo ?? '')
const selectedReceipt = ref(receiptNoDraft.value)
const parallelNoDraft = ref('')
const message = ref('')
const messageOk = ref(true)

const syncedItems = computed(() => board.value.waitlist.filter((item) => item.parallelNo || item.aliquotConfirmed))

function report(outcome: CommandOutcome): void {
  messageOk.value = outcome.ok
  message.value = outcome.message + (outcome.replayed ? '（幂等重放，返回原结果，未重复生成平行记录）' : '')
}

function onSelectReceipt(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  receiptNoDraft.value = value
}

function submit(receiptNo: string, parallelNo: string): void {
  const normalizedReceipt = receiptNo.trim()
  if (!normalizedReceipt) {
    messageOk.value = false
    message.value = '请填写或选择位置递补回执编号'
    return
  }
  try {
    const outcome = confirmParallelAliquotAction({
      receiptNo: normalizedReceipt,
      parallelNo: parallelNo.trim() || undefined,
      requestId: createRequestId('parallel-confirm'),
    })
    report(outcome)
    if (outcome.ok) parallelNoDraft.value = ''
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '平行分样确认失败'
  }
}

function onConfirm(): void {
  submit(receiptNoDraft.value, parallelNoDraft.value)
}

function onConfirmReceipt(receiptNo: string): void {
  receiptNoDraft.value = receiptNo
  selectedReceipt.value = receiptNo
  submit(receiptNo, parallelNoDraft.value)
}
</script>

<style scoped>
.parallel-receipt-panel {
  margin: 18px 0 26px;
  padding: 18px;
  background: #fff;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
}
.pr-head h3 {
  margin: 0 0 6px;
  font-size: 19px;
  color: #163e32;
}
.pr-sub {
  margin: 0;
  max-width: 880px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--muted, #50665e);
}
.pr-link {
  color: #175849;
  font-weight: 700;
}
.pr-message {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.6;
}
.pr-message.ok {
  background: #e8f3ec;
  border: 1px solid #b9d8c4;
  color: #1d5c3a;
}
.pr-message.bad {
  background: #fdecea;
  border: 1px solid #f3b9b2;
  color: #b42318;
}
.pr-card {
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 10px;
  padding: 14px 16px;
  margin-top: 14px;
  background: #fbfdfb;
}
.pr-card h4 {
  margin: 0 0 10px;
  font-size: 15px;
  color: #163e32;
}
.pr-form {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto;
  gap: 12px;
  align-items: end;
}
.pr-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted, #50665e);
}
.pr-field-wide {
  min-width: 0;
}
.pr-field input,
.pr-select-row select {
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px;
  background: #fff;
}
.pr-form-actions {
  display: flex;
}
.pr-select-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  font-size: 13px;
  color: var(--muted, #50665e);
  flex-wrap: wrap;
}
.pr-select-row select {
  flex: 1;
  min-width: 260px;
  max-width: 560px;
}
.pr-empty {
  margin: 0;
  font-size: 13px;
  color: var(--muted, #50665e);
  line-height: 1.7;
}
.pr-receipts {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pr-receipt {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: flex-start;
  border: 1px solid #c3d4f2;
  border-radius: 10px;
  padding: 12px 14px;
  background: #f7f9ff;
  flex-wrap: wrap;
}
.pr-receipt.used {
  border-color: #b9d8c4;
  background: #f4faf6;
}
.pr-receipt-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.pr-receipt-main strong {
  font-family: 'IBM Plex Mono', monospace;
  color: #234a9c;
  font-size: 14px;
}
.pr-badge {
  align-self: flex-start;
  font-size: 12px;
  border-radius: 999px;
  padding: 2px 10px;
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
.pr-receipt-meta {
  font-size: 12.5px;
  color: #1f2937;
}
.pr-receipt-reason {
  font-size: 12.5px;
  color: var(--muted, #50665e);
  line-height: 1.6;
}
.pr-receipt-synced {
  font-size: 12.5px;
  color: #1d5c3a;
  font-weight: 600;
}
.pr-sync-table {
  font-size: 12.5px;
}
@media (max-width: 900px) {
  .pr-form {
    grid-template-columns: 1fr;
  }
}
</style>
