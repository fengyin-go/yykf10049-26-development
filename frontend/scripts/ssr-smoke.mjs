/**
 * 通过 Vite 的 SSR 加载能力真实编译并渲染两个新面板 SFC，
 * 断言关键 testid 与 B7 剧本初始文案出现在渲染结果中。
 * 用法：node scripts/ssr-smoke.mjs
 */
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  root: new URL('..', import.meta.url).pathname,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
})

try {
  const mod = await server.ssrLoadModule('/scripts/ssr-smoke-entry.ts')
  const { blindHtml, parallelHtml } = await mod.renderPanels()

  const blindTokens = [
    'data-testid="blind-replenish-board"',
    'data-testid="slot-1"',
    'data-testid="slot-2"',
    'data-testid="slot-1-holder"',
    'B7-01',
    'B7-02',
    'data-testid="todo-todo-return-b701"',
    'data-testid="todo-todo-confirm-b702"',
    'data-testid="todo-action-todo-return-b701"',
    'data-testid="todo-action-todo-confirm-b702"',
    'data-testid="apply-waitlist"',
    'data-testid="quick-add-third"',
    'data-testid="replenish-bottle-no"',
    'data-testid="replenish-reason"',
    'data-testid="run-scenario-demo"',
    'data-testid="replenish-reset"',
    '位置递补回执',
    '待递补',
  ]
  for (const token of blindTokens) {
    assert.ok(blindHtml.includes(token), `盲样面板 SSR 缺少：${token}`)
  }

  const parallelTokens = [
    'data-testid="parallel-receipt-board"',
    'data-testid="receipt-no-input"',
    'data-testid="receipt-select"',
    'data-testid="parallel-confirm"',
    'data-testid="parallel-receipt-list"',
    '凭位置递补回执确认分样',
  ]
  for (const token of parallelTokens) {
    assert.ok(parallelHtml.includes(token), `平行面板 SSR 缺少：${token}`)
  }

  console.log(`SSR 冒烟通过：盲样面板 ${blindHtml.length} 字符，平行面板 ${parallelHtml.length} 字符，关键节点齐全`)
} finally {
  await server.close()
}
