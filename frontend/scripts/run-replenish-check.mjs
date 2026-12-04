/**
 * 用仓库已有的 esbuild 把 TypeScript 校验脚本打包成 ESM 后交给 Node 运行，
 * 不引入新依赖。包含：
 *  1) verify-replenish.ts        纯领域引擎的 B7 剧本 / 不变量 / 幂等校验；
 *  2) verify-store-integration.ts 真实 Vue store + 本地数据层联动校验。
 * 用法：npm test
 */
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '..')
const outDir = path.join(root, 'node_modules', '.cache')
fs.mkdirSync(outDir, { recursive: true })

const define = {
  __VUE_OPTIONS_API__: 'true',
  __VUE_PROD_DEVTOOLS__: 'false',
  __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
}

const suites = [
  { entry: 'verify-replenish.ts', out: 'verify-replenish.mjs', alias: false },
  { entry: 'verify-store-integration.ts', out: 'verify-store-integration.mjs', alias: true },
]

let failed = false
for (const suite of suites) {
  const outfile = path.join(outDir, suite.out)
  await build({
    entryPoints: [path.join(scriptDir, suite.entry)],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    logLevel: 'warning',
    define,
    ...(suite.alias ? { alias: { '@': path.join(root, 'src') } } : {}),
  })
  console.log(`\n===== 运行 ${suite.entry} =====`)
  const result = spawnSync(process.execPath, [outfile], { stdio: 'inherit', cwd: root })
  if (result.status !== 0) failed = true
}

process.exit(failed ? 1 : 0)
