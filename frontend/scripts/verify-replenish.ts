/**
 * B7 位置递补剧本 · 场景校验（由 scripts/run-replenish-check.mjs 用 esbuild
 * 打包后在 Node 中运行，不依赖浏览器与测试框架）。
 *
 * 覆盖需求：
 *  - 两位置均占时第三瓶申请待递补、保留瓶号与原送检对象、出具带原因回执；
 *  - 第一瓶退回 1 号位，第三瓶最多取得一次 1 号位；
 *  - 分样与递补并发：只释放已退回的 1 号位，2 号仍属原瓶；
 *  - 第二瓶迟到的分样确认可受理且原位锁定，已确认瓶不能被递补挪走；
 *  - 平行样品持回执确认分样，结果同步盲样候补清单；
 *  - 候补轨迹可查「无位置 → 1 号位」；
 *  - 同批同版一个位置最多兑现一瓶；
 *  - 旧操作重投（requestId 与业务事件键）返回原结果且无重复效果；
 *  - 两种并发交错顺序、以及「先平行确认后退位」顺序，终态一致；
 *  - 状态序列化往返后不变量依然成立。
 */
import assert from 'node:assert/strict'
import {
  ReplenishEngine,
  createSeedState,
  verifyInvariants,
  type BoardState,
} from '../src/domain/blind-replenish'

let passed = 0
const failures: string[] = []

function check(name: string, fn: () => void): void {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push(name)
    console.error(`  ✗ ${name}`)
    console.error(
      error instanceof Error
        ? `    ${(error.stack ?? error.message).split('\n').slice(0, 5).join('\n    ')}`
        : `    ${String(error)}`,
    )
  }
}

function assertHealthy(engine: ReplenishEngine, label: string): void {
  const errors = verifyInvariants(engine.state)
  assert.deepEqual(errors, [], `[${label}] 不变量违规：${errors.join('；')}`)
}

function includesText(haystack: string, needle: string, message?: string): void {
  assert.ok(
    String(haystack ?? '').includes(needle),
    message ?? `期望文本包含「${needle}」，实际：${String(haystack ?? '')}`,
  )
}

function counts(engine: ReplenishEngine) {
  return {
    waitlist: engine.state.waitlist.length,
    receipts: Object.keys(engine.state.receipts).length,
    parallels: Object.keys(engine.state.parallels).length,
    awardEvents: engine.state.events.filter((e) => e.type === 'position_awarded').length,
    slotReturnEvents: engine.state.events.filter((e) => e.type === 'slot_returned').length,
    syncEvents: engine.state.events.filter((e) => e.type === 'parallel_synced').length,
  }
}

// ---------------------------------------------------------------- 剧本一：标准顺序

check('剧本一：标准流程（候补→退位递补→迟到分样确认→平行确认同步）', () => {
  const engine = new ReplenishEngine()
  assertHealthy(engine, 'seed')

  const snap0 = engine.snapshot()
  assert.equal(snap0.stats.slotOccupied, 2, '初始两个位置都被暂占')
  assert.equal(snap0.slots[0].holderBottleNo, 'B7-01')
  assert.equal(snap0.slots[1].holderBottleNo, 'B7-02')
  assert.equal(snap0.stats.todoPending, 2, '退位与迟到分样确认两条待办同时在列')

  // 1) 第三瓶加入，申请留为待递补，保留瓶号 + 原送检对象，出具回执（带原因）。
  const apply = engine.applyWaitlist({
    bottleNo: 'B7-03',
    submittedObject: 'YSD-B7-03',
    reason: 'B7 同版两个位置均被暂占，空位用尽，第三瓶申请待递补',
    requestId: 'req-apply-c',
  })
  assert.equal(apply.ok, true, apply.message)
  const c = engine.state.waitlist.find((w) => w.bottleNo === 'B7-03')!
  assert.ok(c, '候补清单存在第三瓶')
  assert.equal(c.status, '待递补')
  assert.equal(c.position, null, '尚未得到位置时 position 必须为空')
  assert.equal(c.bottleNo, 'B7-03', '瓶号保留')
  assert.equal(c.submittedObject, 'YSD-B7-03', '原送检对象不得输掉')
  assert.match(c.receiptNo, /^HC-B7-\d{3}$/)
  const receipt = engine.state.receipts[c.receiptNo]
  assert.equal(receipt.status, '待使用')
  includesText(receipt.reason, '空位用尽', '回执必须说明原因')
  assert.equal(engine.state.bottles['B7-03'].phase, '待递补')
  assert.equal(engine.state.bottles['B7-03'].slotNo, null)

  // 2) 同一 requestId 重投申请：返回原回执，不新增候补 / 回执。
  const applyReplay = engine.applyWaitlist({
    bottleNo: 'B7-03',
    submittedObject: 'YSD-B7-03',
    reason: 'B7 同版两个位置均被暂占，空位用尽，第三瓶申请待递补',
    requestId: 'req-apply-c',
  })
  assert.equal(applyReplay.ok, true)
  assert.equal(applyReplay.replayed, true, 'requestId 重投标记为幂等回放')
  assert.equal(applyReplay.data?.receiptNo, c.receiptNo, '重投返回原回执编号')
  assert.equal(counts(engine).waitlist, 1)
  assert.equal(counts(engine).receipts, 1)

  // 3) 无 requestId 的重复申请（旧操作再次提交）同样返回原记录。
  const applyAgain = engine.applyWaitlist({ bottleNo: 'B7-03' })
  assert.equal(applyAgain.ok, true)
  assert.equal(applyAgain.data?.receiptNo, c.receiptNo)
  assert.equal(counts(engine).waitlist, 1)

  // 4) 第一瓶退位，退回 1 号位 → 第三瓶最多取得一次 1 号位。
  const ret = engine.returnSlot({ slotNo: '1', bottleNo: 'B7-01', requestId: 'req-return-1' })
  assert.equal(ret.ok, true, ret.message)
  assert.equal(ret.data?.releasedBottleNo, 'B7-01')
  assert.equal(ret.data?.awarded?.bottleNo, 'B7-03')
  assert.equal(ret.data?.awarded?.position, '1')

  const slot1 = engine.state.slots.find((s) => s.slotNo === '1')!
  const slot2 = engine.state.slots.find((s) => s.slotNo === '2')!
  assert.equal(slot1.holderBottleNo, 'B7-03', '1 号位兑现给第三瓶')
  assert.equal(slot1.releasedByBottleNo, 'B7-01')
  assert.equal(slot2.holderBottleNo, 'B7-02', '并发下 2 号位仍属于原瓶第二瓶')
  assert.equal(engine.state.bottles['B7-01'].phase, '已退位')
  assert.equal(engine.state.bottles['B7-02'].slotNo, '2')

  assert.equal(c.position, '1')
  assert.equal(c.awardCount, 1, '第三瓶兑现次数恰为一次')
  assert.equal(c.status, '已递补')
  const awardTrace = c.trace.find((t) => t.type === 'position_awarded')!
  assert.equal(awardTrace.positionBefore, null)
  assert.equal(awardTrace.positionAfter, '1')
  includesText(awardTrace.label, '无位置')
  includesText(awardTrace.label, '1号位')

  // 5) 退位操作 requestId 重投：原结果，不产生第二次兑现。
  const retReplay = engine.returnSlot({ slotNo: '1', bottleNo: 'B7-01', requestId: 'req-return-1' })
  assert.equal(retReplay.replayed, true)
  assert.equal(retReplay.data?.awarded?.receiptNo, c.receiptNo)
  assert.equal(c.awardCount, 1)
  assert.equal(counts(engine).awardEvents, 1)

  // 6) 不带 requestId 重投第一瓶的旧退位（同业务事件键）：返回原结果。
  const retAgain = engine.returnSlot({ slotNo: '1', bottleNo: 'B7-01' })
  assert.equal(retAgain.ok, true)
  assert.equal(retAgain.replayed, true)
  assert.equal(retAgain.data?.awarded?.bottleNo, 'B7-03', '重投返回首次兑现结果')
  assert.equal(c.awardCount, 1)
  assert.equal(slot1.holderBottleNo, 'B7-03', '重复退位不得改变当前兑现')
  assert.equal(counts(engine).awardEvents, 1)

  // 7) 第二瓶迟到的分样确认（经待办处理）：2 号位原位锁定。
  const todo = engine.completeTodo({ todoId: 'todo-confirm-b702', requestId: 'req-todo-b702' })
  assert.equal(todo.ok, true, todo.message)
  assert.equal(engine.state.todos.find((t) => t.id === 'todo-confirm-b702')!.status, '已完成')
  assert.equal(slot2.aliquotConfirmed, true)
  assert.equal(slot2.holderBottleNo, 'B7-02')
  assert.equal(engine.state.bottles['B7-02'].phase, '分样已确认')
  assert.equal(engine.state.bottles['B7-02'].lockedSlotNo, '2')

  // 8) 已确认的 2 号位不能被退位 / 递补挪走。
  const tryMove2 = engine.returnSlot({ slotNo: '2', bottleNo: 'B7-02' })
  assert.equal(tryMove2.ok, false)
  includesText(tryMove2.message, '不能退位')
  assert.equal(slot2.holderBottleNo, 'B7-02')
  assert.equal(slot2.aliquotConfirmed, true)

  // 待办里的退位事项也应在第 4 步处理时自动勾销。
  assert.equal(engine.state.todos.find((t) => t.id === 'todo-return-b701')!.status, '已完成')
  assert.equal(engine.snapshot().stats.todoPending, 0)

  // 9) 平行样品持回执确认第三瓶分样 → 同步候补清单。
  const par = engine.confirmParallelAliquot({
    receiptNo: c.receiptNo,
    parallelNo: 'PL-B7-03',
    requestId: 'req-parallel-c',
  })
  assert.equal(par.ok, true, par.message)
  assert.equal(par.data.parallelNo, 'PL-B7-03')
  assert.equal(engine.state.receipts[c.receiptNo].status, '已核销')
  assert.equal(c.aliquotConfirmed, true)
  assert.equal(c.parallelNo, 'PL-B7-03')
  assert.equal(c.status, '分样已确认')
  assert.equal(slot1.aliquotConfirmed, true, '第三瓶确认后 1 号位同步锁定')
  assert.equal(slot1.holderBottleNo, 'B7-03')
  assert.equal(engine.state.bottles['B7-03'].lockedSlotNo, '1')

  const syncTrace = c.trace.find((t) => t.type === 'parallel_synced')!
  assert.ok(syncTrace, '候补轨迹含平行同步记录')

  // 10) 平行确认 requestId 重投 / 重复提交：返回原结果，平行记录只有一条。
  const parReplay = engine.confirmParallelAliquot({ receiptNo: c.receiptNo, parallelNo: 'PL-B7-03', requestId: 'req-parallel-c' })
  assert.equal(parReplay.replayed, true)
  assert.equal(parReplay.data.parallelNo, 'PL-B7-03')
  const parAgain = engine.confirmParallelAliquot({ receiptNo: c.receiptNo })
  assert.equal(parAgain.ok, true)
  assert.equal(parAgain.replayed, true)
  assert.equal(counts(engine).parallels, 1)
  assert.equal(counts(engine).syncEvents, 1)

  // 11) replayOperation 台账查询返回原结果。
  const historical = engine.replayOperation('req-return-1')
  assert.ok(historical)
  assert.equal(historical?.ok, true)
  assert.equal((historical?.data as { awarded: { bottleNo: string } }).awarded.bottleNo, 'B7-03')

  assertHealthy(engine, '剧本一终态')

  // 12) 界面快照：打开原候补能查到从无位置到 1 号位。
  const view = engine.snapshot()
  const cView = view.waitlist.find((w) => w.bottleNo === 'B7-03')!
  assert.equal(cView.positionLabel, '1号位')
  includesText(cView.journey, '无位置 → 1号位')
  const labels = cView.trace.map((t) => t.label).join(' | ')
  includesText(labels, '保留瓶号 B7-03')
  includesText(labels, 'HC-B7-001')
  includesText(labels, '无位置 → 1号位')
  includesText(labels, 'PL-B7-03')

  console.log(
    '    终态位置：',
    view.slots.map((s) => `${s.label}=${s.holderBottleNo ?? '空'}(${s.stateLabel})`).join('；'),
  )
})

// ---------------------------------------------------------------- 剧本二：并发交错反向顺序

check('剧本二：并发交错（先处理第二瓶迟到确认，再处理第一瓶退位）终态一致', () => {
  const engine = new ReplenishEngine()
  engine.applyWaitlist({ bottleNo: 'B7-03', requestId: 'c-apply' })

  // 先到的是第二瓶迟到的分样确认（经待办）。
  const b2 = engine.completeTodo({ todoId: 'todo-confirm-b702', requestId: 'c-b2' })
  assert.equal(b2.ok, true, b2.message)
  const slot2 = engine.state.slots.find((s) => s.slotNo === '2')!
  assert.equal(slot2.holderBottleNo, 'B7-02')
  assert.equal(slot2.aliquotConfirmed, true)

  // 此时 1 号位仍被 B7-01 暂占，第三瓶仍无位置。
  const c = engine.state.waitlist[0]
  assert.equal(c.position, null)

  // 再处理第一瓶退位 → 只释放 1 号位并兑现 C；2 号位未受影响。
  const r1 = engine.completeTodo({ todoId: 'todo-return-b701', requestId: 'c-r1' })
  assert.equal(r1.ok, true, r1.message)
  const slot1 = engine.state.slots.find((s) => s.slotNo === '1')!
  assert.equal(slot1.holderBottleNo, 'B7-03')
  assert.equal(c.position, '1')
  assert.equal(c.awardCount, 1)
  assert.equal(slot2.holderBottleNo, 'B7-02')
  assert.equal(slot2.aliquotConfirmed, true)

  // 最后平行确认 C。
  const pc = engine.confirmParallelAliquot({ receiptNo: c.receiptNo, requestId: 'c-pc' })
  assert.equal(pc.ok, true, pc.message)
  assert.equal(slot1.aliquotConfirmed, true)
  assertHealthy(engine, '剧本二终态')

  const finalSlots = engine.snapshot().slots
  assert.deepEqual(
    finalSlots.map((s) => [s.slotNo, s.holderBottleNo, s.aliquotConfirmed]),
    [
      ['1', 'B7-03', true],
      ['2', 'B7-02', true],
    ],
  )
})

// ---------------------------------------------------------------- 剧本三：先平行确认，后退位

check('剧本三：第三瓶先平行确认分样（尚无位置），1 号位退回后仍兑现给它', () => {
  const engine = new ReplenishEngine()
  const apply = engine.applyWaitlist({ bottleNo: 'B7-03', requestId: 'd-apply' })
  const receiptNo = apply.data.receiptNo
  const pc = engine.confirmParallelAliquot({ receiptNo, parallelNo: 'PL-B7-03', requestId: 'd-pc' })
  assert.equal(pc.ok, true, pc.message)
  const c = engine.state.waitlist[0]
  assert.equal(c.aliquotConfirmed, true)
  assert.equal(c.status, '分样已确认')
  assert.equal(c.position, null, '确认时还没有位置，候补资格与轨迹保留')

  const ret = engine.returnSlot({ slotNo: '1', bottleNo: 'B7-01', requestId: 'd-ret' })
  assert.equal(ret.ok, true, ret.message)
  assert.equal(ret.data.awarded?.bottleNo, 'B7-03')
  const slot1 = engine.state.slots.find((s) => s.slotNo === '1')!
  assert.equal(slot1.holderBottleNo, 'B7-03')
  assert.equal(slot1.aliquotConfirmed, true, '已确认候补兑现后直接锁定原位')
  assert.equal(c.position, '1')
  const award = c.trace.find((t) => t.type === 'position_awarded')!
  assert.equal(award.positionBefore, null)
  assert.equal(award.positionAfter, '1')
  assertHealthy(engine, '剧本三终态')
})

// ---------------------------------------------------------------- 剧本四：一个位置最多一瓶 + 多余候补

check('剧本四：两个候补同时在列，1 号位只兑现队首一瓶，旧退位重投不照顾第二瓶', () => {
  const engine = new ReplenishEngine()
  engine.applyWaitlist({ bottleNo: 'B7-03', requestId: 'e-c3' })
  engine.applyWaitlist({ bottleNo: 'B7-04', submittedObject: 'YSD-B7-04', requestId: 'e-c4' })
  assert.equal(engine.state.waitlist.length, 2)

  const ret = engine.returnSlot({ slotNo: '1', bottleNo: 'B7-01', requestId: 'e-ret1' })
  assert.equal(ret.ok, true)
  assert.equal(ret.data.awarded?.bottleNo, 'B7-03', '队首候补取得 1 号位')
  const c4 = engine.state.waitlist.find((w) => w.bottleNo === 'B7-04')!
  assert.equal(c4.position, null, '第二候补仍无位置，且原送检对象保留')
  assert.equal(c4.submittedObject, 'YSD-B7-04')

  // 重投第一瓶的旧退位：绝不能把同一位置再兑现给 B7-04。
  const replay = engine.returnSlot({ slotNo: '1', bottleNo: 'B7-01' })
  assert.equal(replay.replayed, true)
  assert.equal(c4.position, null)
  const slot1 = engine.state.slots.find((s) => s.slotNo === '1')!
  assert.equal(slot1.holderBottleNo, 'B7-03')
  const awardKeys = engine.state.waitlist.filter((w) => w.position).map((w) => `${w.batch}/${w.version}/${w.position}:${w.bottleNo}`)
  assert.deepEqual(awardKeys, ['B7/V1/1:B7-03'])
  assertHealthy(engine, '剧本四终态')

  // 2 号位的 B7-02 确认后同样不可被任何递补触碰。
  engine.confirmBottleAliquot({ bottleNo: 'B7-02' })
  const bad = engine.returnSlot({ slotNo: '2', bottleNo: 'B7-02' })
  assert.equal(bad.ok, false)
  assertHealthy(engine, '剧本四确认 2 号后')
})

// ---------------------------------------------------------------- 剧本五：异常与入口校验

check('剧本五：入口校验与错误路径（缺瓶号 / 假回执 / 假位置 / 归属不一致 / 假待办）', () => {
  const engine = new ReplenishEngine()
  const noBottle = engine.applyWaitlist({ bottleNo: '   ' })
  assert.equal(noBottle.ok, false)
  includesText(noBottle.message, '瓶号')

  const unknownReceipt = engine.confirmParallelAliquot({ receiptNo: 'HC-B7-999' })
  assert.equal(unknownReceipt.ok, false)
  includesText(unknownReceipt.message, '位置递补回执')

  const missingSlot = engine.returnSlot({ slotNo: '9' })
  assert.equal(missingSlot.ok, false)

  const mismatch = engine.returnSlot({ slotNo: '1', bottleNo: 'B7-02' })
  assert.equal(mismatch.ok, false, '位置与瓶号不一致时拒绝')
  assert.equal(engine.state.slots.find((s) => s.slotNo === '1')!.holderBottleNo, 'B7-01', '拒绝后状态不变')

  const missingTodo = engine.completeTodo({ todoId: 'nope' })
  assert.equal(missingTodo.ok, false)

  // 默认原因包含批次 / 版次 / 占用位置。
  const applied = engine.applyWaitlist({ bottleNo: 'B7-03' })
  assert.equal(applied.ok, true)
  includesText(applied.data.reason, 'B7')
  includesText(applied.data.reason, 'V1')
  includesText(applied.data.reason, '1号位')
  includesText(applied.data.reason, '2号位')
})

// ---------------------------------------------------------------- 剧本六：持久化往返

check('剧本六：状态序列化 / 反序列化后剧本可继续，幂等台账保留，reset 回开局', () => {
  const engine1 = new ReplenishEngine()
  engine1.applyWaitlist({ bottleNo: 'B7-03', requestId: 'f-apply' })
  engine1.returnSlot({ slotNo: '1', bottleNo: 'B7-01', requestId: 'f-return' })
  engine1.confirmParallelAliquot({ receiptNo: engine1.state.waitlist[0].receiptNo, requestId: 'f-parallel' })

  const json = JSON.stringify(engine1.state)
  const restored = new ReplenishEngine(JSON.parse(json) as BoardState)
  assertHealthy(restored, '往返后')
  const c = restored.state.waitlist[0]
  assert.equal(c.position, '1')
  assert.equal(c.status, '分样已确认')
  assert.equal(restored.state.slots.find((s) => s.slotNo === '1')!.holderBottleNo, 'B7-03')

  // 台账也随持久化保留：重投仍返回原结果。
  const replay = restored.applyWaitlist({ bottleNo: 'B7-03', requestId: 'f-apply' })
  assert.equal(replay.replayed, true)
  assert.equal(restored.state.waitlist.length, 1)

  // reset 回到干净 B7 开局。
  restored.reset()
  assert.equal(restored.state.waitlist.length, 0)
  assert.equal(restored.state.todos.length, 2)
  assert.equal(restored.state.slots.every((s) => s.holderBottleNo), true)
  assertHealthy(restored, 'reset 后')
})

// ---------------------------------------------------------------- 种子自检

check('种子：createSeedState 自身满足不变量', () => {
  const state = createSeedState()
  assert.deepEqual(verifyInvariants(state), [])
  const engine = new ReplenishEngine(state)
  assert.equal(engine.snapshot().stats.slotTotal, 2)
})

console.log(`\n结果：${passed} 个场景通过${failures.length ? `，${failures.length} 个失败（${failures.join('、')}）` : '，全部通过 ✅'}`)
if (failures.length > 0) process.exitCode = 1
