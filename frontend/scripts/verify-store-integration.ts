/**
 * 存储联动校验：直接驱动界面使用的 blind-replenish-store 单例动作，
 * 验证 Vue 响应式快照、引擎幂等台账与通用模块 EntryRow 同步在同一条链路上成立。
 * 由 scripts/run-replenish-check.mjs 打包后在 Node 运行（window/localStorage 缺失时
 * local-store 自动回退到种子数据 + 内存缓存）。
 */
import assert from 'node:assert/strict'

import { listRows } from '../src/data/local-store'
import {
  applyWaitlistAction,
  board,
  completeTodoAction,
  confirmParallelAliquotAction,
  resetReplenishScenario,
  runScenarioDemoAction,
} from '../src/domain/blind-replenish-store'

let failures = 0
function check(name: string, fn: () => void): void {
  try {
    fn()
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  ✗ ${name}`)
    console.error(error instanceof Error ? `    ${error.stack?.split('\n').slice(0, 5).join('\n    ')}` : error)
  }
}

function blindRow(bottleNo: string) {
  return listRows('blind').find((row) => String(row['盲样编号'] ?? '') === bottleNo)
}
function duplicateRow(parallelNo: string) {
  return listRows('duplicate').find((row) => String(row['平行编号'] ?? '') === parallelNo)
}

// --------------------------------------------------------------- 手工链路

console.log('\n[存储联动 A] 逐动作驱动真实 store 并核对通用清单同步')

resetReplenishScenario()
check('重置后快照回到 B7 开局，通用表保留种子行', () => {
  assert.equal(board.value.stats.slotOccupied, 2)
  assert.equal(board.value.stats.todoPending, 2)
  assert.ok(listRows('blind').some((row) => String(row['盲样编号']) === 'BLIN-0001'))
  assert.equal(blindRow('B7-03'), undefined)
})

check('申请第三瓶：快照候补 + blind 通用行同步为「待递补（暂无位置）」', () => {
  const outcome = applyWaitlistAction({
    bottleNo: 'B7-03',
    submittedObject: 'YSD-B7-03',
    reason: 'B7 两个位置均被暂占，空位用尽',
    requestId: 'int-apply-c',
  })
  assert.equal(outcome.ok, true, outcome.message)
  assert.equal(board.value.waitlist.length, 1)
  const row = blindRow('B7-03')!
  assert.ok(row, 'blind 通用表出现 B7-03 行')
  assert.equal(row['插入位置'], '待递补（暂无位置）')
  assert.equal(row.status, '待确认')
  assert.ok(String(row['附注'] ?? '').includes('HC-B7-001'), `附注应含回执号：${row['附注']}`)
})

check('处理第一瓶退位待办：1 号位兑现 B7-03，B7-01 行变为已撤回', () => {
  const outcome = completeTodoAction({ todoId: 'todo-return-b701', requestId: 'int-return-b701' })
  assert.equal(outcome.ok, true, outcome.message)
  assert.equal(board.value.slots.find((s) => s.slotNo === '1')!.holderBottleNo, 'B7-03')
  assert.equal(board.value.waitlist[0].position, '1')
  assert.equal(blindRow('B7-03')!['插入位置'], '1号位')
  assert.equal(blindRow('B7-01')!.status, '已撤回')
})

check('处理第二瓶迟到分样确认：B7-02 行已确认且 2 号位不动', () => {
  const outcome = completeTodoAction({ todoId: 'todo-confirm-b702', requestId: 'int-confirm-b702' })
  assert.equal(outcome.ok, true, outcome.message)
  assert.equal(board.value.slots.find((s) => s.slotNo === '2')!.holderBottleNo, 'B7-02')
  assert.equal(blindRow('B7-02')!.status, '已确认')
})

check('平行样品持回执确认：duplicate 通用表新增 PL-B7-03，blind B7-03 转已确认', () => {
  const receiptNo = board.value.waitlist[0].receiptNo
  const outcome = confirmParallelAliquotAction({
    receiptNo,
    parallelNo: 'PL-B7-03',
    requestId: 'int-parallel-c',
  })
  assert.equal(outcome.ok, true, outcome.message)
  const dRow = duplicateRow('PL-B7-03')!
  assert.ok(dRow, 'duplicate 通用表出现平行样品行')
  assert.equal(dRow.status, '已确认')
  assert.ok(String(dRow['用途说明'] ?? '').includes(receiptNo), `用途说明应含回执：${dRow['用途说明']}`)
  const bRow = blindRow('B7-03')!
  assert.equal(bRow.status, '已确认')
  assert.equal(bRow['插入位置'], '1号位')
  assert.ok(String(bRow['附注'] ?? '').includes('PL-B7-03'), `附注应含平行编号：${bRow['附注']}`)
  assert.equal(board.value.waitlist[0].journey, '无位置 → 1号位（回执 HC-B7-001）')
})

check('同一 requestId 重投申请：返回原结果且通用行不重复', () => {
  const beforeBlind = listRows('blind').length
  const beforeDup = listRows('duplicate').length
  const replay = applyWaitlistAction({
    bottleNo: 'B7-03',
    submittedObject: 'YSD-B7-03',
    reason: 'B7 两个位置均被暂占，空位用尽',
    requestId: 'int-apply-c',
  })
  assert.equal(replay.replayed, true)
  assert.equal(listRows('blind').length, beforeBlind)
  assert.equal(listRows('duplicate').length, beforeDup)
  assert.equal(listRows('blind').filter((r) => String(r['盲样编号']) === 'B7-03').length, 1)
  assert.equal(listRows('duplicate').filter((r) => String(r['平行编号']) === 'PL-B7-03').length, 1)
})

// --------------------------------------------------------------- 一键剧本

console.log('\n[存储联动 B] 重置后「一键演练 B7 剧本」走完整链路')

resetReplenishScenario()
check('一键演练返回成功且终态与剧本一一致', () => {
  const outcome = runScenarioDemoAction()
  assert.equal(outcome.ok, true, outcome.message)
  const slots = board.value.slots.map((s) => [s.slotNo, s.holderBottleNo, s.aliquotConfirmed])
  assert.deepEqual(slots, [
    ['1', 'B7-03', true],
    ['2', 'B7-02', true],
  ])
  const c = board.value.waitlist.find((w) => w.bottleNo === 'B7-03')!
  assert.equal(c.position, '1')
  assert.equal(c.status, '分样已确认')
  assert.equal(c.awardCount, 1)
  assert.ok(c.journey.includes('无位置 → 1号位'), `journey 异常：${c.journey}`)
  assert.ok(duplicateRow('PL-B7-03'), '演练同步出平行样品行')
  assert.equal(blindRow('B7-03')!.status, '已确认')
  assert.equal(blindRow('B7-02')!.status, '已确认')
  assert.equal(blindRow('B7-01')!.status, '已撤回')
})

check('再次一键演练：所有步骤幂等，不产生重复行 / 重复兑现', () => {
  const blindCount = listRows('blind').length
  const dupCount = listRows('duplicate').length
  const outcome = runScenarioDemoAction()
  assert.equal(outcome.ok, true, outcome.message)
  assert.equal(board.value.waitlist[0].awardCount, 1)
  assert.equal(Object.keys(board.value.parallels).length, 1)
  assert.equal(listRows('blind').length, blindCount)
  assert.equal(listRows('duplicate').length, dupCount)
})

console.log(`\n存储联动结果：${failures === 0 ? '全部通过 ✅' : `${failures} 项失败 ❌`}`)
if (failures > 0) process.exitCode = 1
