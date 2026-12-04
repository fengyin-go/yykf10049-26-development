/** SSR 冒烟入口：被 scripts/ssr-smoke.mjs 通过 vite.ssrLoadModule 加载。 */
import { createSSRApp, h, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'

import BlindReplenishPanel from '../src/components/BlindReplenishPanel.vue'
import ParallelReceiptPanel from '../src/components/ParallelReceiptPanel.vue'

const RouterLinkStub: Component = {
  name: 'RouterLink',
  props: { to: { type: [String, Object], default: '/' } },
  setup(_props, { slots }) {
    return () => h('a', { href: '#' }, slots.default?.())
  },
}

export async function renderPanels(): Promise<{ blindHtml: string; parallelHtml: string }> {
  const blindApp = createSSRApp(BlindReplenishPanel)
  blindApp.component('RouterLink', RouterLinkStub)
  const blindHtml = await renderToString(blindApp)

  const parallelApp = createSSRApp(ParallelReceiptPanel)
  parallelApp.component('RouterLink', RouterLinkStub)
  const parallelHtml = await renderToString(parallelApp)

  return { blindHtml, parallelHtml }
}
