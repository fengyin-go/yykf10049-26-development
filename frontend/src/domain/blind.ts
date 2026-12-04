import type { EntryRow } from '@/data/types'

// 位置递补回执（空位用尽续办）领域引擎：B7 批次位置暂占 / 候补 / 递补兑现 /
// 平行样品持回执分样同步 / 幂等重放的完整规则都在 blind-replenish.ts，
// 这里原样转出，便于通过 domainFor('blind') 统一取用。
export * from './blind-replenish'

export const MODULE = 'blind'
export const ENTITY = '盲样'
export const NAME = '盲样插入'
export const OPERATION_TERM = "盲样确认"
export const FIELDS = ["盲样编号", "插入批次", "插入位置", "标准值", "负责人", "附注"]
export const REQUIRED_FIELDS = ["盲样编号", "插入批次", "插入位置"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"盲样确认": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
