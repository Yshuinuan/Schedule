/** AI 面板展示纯函数：消息排序、计划 preview 的前后值、依赖判断。 */
import type { AiPlanDto, AiStepDto, ChatMessageDto } from '../../shared/api'

const FIELD_LABELS: Record<string, string> = {
  title: '名称',
  body: '正文',
  bodyMd: '正文',
  status: '状态',
  dueDay: '截止',
  dueTime: '截止时刻',
  priority: '优先级',
  estimateMin: '预计',
  effectiveDay: '日期',
  day: '日期',
  startLocal: '开始',
  endLocal: '结束',
  name: '名称',
  text: '内容',
  homeDay: '所属白板',
  archived: '归档',
}

const STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  in_progress: '进行中',
  done: '已完成',
  cancelled: '已取消',
  focus: '专注',
  shortBreak: '短休息',
  idle: '待开始',
  running: '运行中',
  paused: '已暂停',
}

/** 面向用户的取值格式化。 */
export function formatPreviewValue(value: unknown): string {
  if (value === null || value === undefined) return '空'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return STATUS_LABELS[value] ?? value
  if (Array.isArray(value)) return value.map((item) => formatPreviewValue(item)).join('、')
  return JSON.stringify(value)
}

function fieldLabel(path: string): string {
  const leaf = path.split('.').pop() ?? path
  return FIELD_LABELS[leaf] ?? leaf
}

function flatten(value: unknown, prefix: string, out: Map<string, unknown>): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    out.set(prefix, value)
    return
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    flatten(child, prefix === '' ? key : `${prefix}.${key}`, out)
  }
}

export interface PreviewChange {
  label: string
  from: string
  to: string
}

export interface PreviewDescription {
  target: string | null
  changes: PreviewChange[]
  notes: string[]
}

/**
 * 从 `preview` 提取“前后值”。preview 是 Record<string, unknown>，契约没有固定字段形状，
 * 因此兼容 before/after、from/to、changes 数组三种常见写法，并给出目标名。
 */
export function describePreview(preview: Record<string, unknown>): PreviewDescription {
  const targetCandidates = ['title', 'name', 'targetTitle', 'itemTitle', 'label', 'subject']
  let target: string | null = null
  for (const key of targetCandidates) {
    const value = preview[key]
    if (typeof value === 'string' && value.trim() !== '') {
      target = value
      break
    }
  }

  const changes: PreviewChange[] = []
  const before = preview.before
  const after = preview.after
  if (
    (typeof before === 'object' && before !== null) ||
    (typeof after === 'object' && after !== null)
  ) {
    const beforeIsNull = before === null || before === undefined
    const beforeMap = new Map<string, unknown>()
    const afterMap = new Map<string, unknown>()
    flatten(before ?? {}, '', beforeMap)
    flatten(after ?? {}, '', afterMap)
    const handled = new Set<string>()
    // p1r 的 item.transition：before.status → after.target，应呈现为「状态：待处理 → 已完成」。
    const statusFrom = beforeMap.get('status')
    const targetTo = afterMap.get('target')
    if (statusFrom !== undefined && targetTo !== undefined) {
      changes.push({
        label: '状态',
        from: formatPreviewValue(statusFrom),
        to: formatPreviewValue(targetTo),
      })
      handled.add('status')
      handled.add('target')
    }
    const technicalLeaves = new Set([
      'version',
      'tool',
      'targetItemId',
      'docId',
      'blockId',
    ])
    const keys = new Set([...beforeMap.keys(), ...afterMap.keys()])
    for (const key of keys) {
      if (key === '' || handled.has(key)) continue
      const leaf = key.split('.').pop() ?? key
      if (technicalLeaves.has(leaf)) continue
      const beforeValue = beforeMap.get(key)
      const afterValue = afterMap.get(key)
      const hasBefore = beforeMap.has(key)
      const hasAfter = afterMap.has(key)
      if (!hasBefore && !hasAfter) continue
      if (hasBefore && hasAfter) {
        if (JSON.stringify(beforeValue) === JSON.stringify(afterValue)) continue
        changes.push({
          label: fieldLabel(key),
          from: formatPreviewValue(beforeValue),
          to: formatPreviewValue(afterValue),
        })
      } else if (hasAfter && (!beforeIsNull || afterValue !== null)) {
        // 创建/记录类：before 没有该字段 → 从「空」到拟议值；更新类只展示 after 新增字段。
        if (afterValue === null || afterValue === undefined) continue
        changes.push({
          label: fieldLabel(key),
          from: '空',
          to: formatPreviewValue(afterValue),
        })
      }
    }
  } else if (before !== undefined || after !== undefined) {
    changes.push({
      label: '值',
      from: formatPreviewValue(before),
      to: formatPreviewValue(after),
    })
  }

  if (Array.isArray(preview.changes)) {
    for (const entry of preview.changes) {
      if (typeof entry !== 'object' || entry === null) continue
      const record = entry as Record<string, unknown>
      const label = record.label ?? record.field ?? record.key ?? '变更'
      const from = record.from ?? record.before
      const to = record.to ?? record.after
      changes.push({
        label: String(label),
        from: formatPreviewValue(from),
        to: formatPreviewValue(to),
      })
    }
  }

  const from = preview.from ?? preview.beforeStatus
  const to = preview.to ?? preview.afterStatus
  if (changes.length === 0 && (from !== undefined || to !== undefined)) {
    changes.push({
      label: '状态',
      from: formatPreviewValue(from),
      to: formatPreviewValue(to),
    })
  }

  const technicalKeys = new Set([
    'before',
    'after',
    'from',
    'to',
    'beforeStatus',
    'afterStatus',
    'changes',
    'expectedVersion',
    'itemId',
    'planId',
    'stepId',
    'dependsOn',
    'dependsOnStepId',
    'dependsOnStepIds',
    'dependencyStepId',
    'kind',
    'tool',
    'targetItemId',
    'docId',
    'blockId',
    'version',
    'target',
  ])
  const notes: string[] = []
  for (const [key, value] of Object.entries(preview)) {
    if (technicalKeys.has(key)) continue
    if (target !== null && targetCandidates.includes(key)) continue
    if (value === null || value === undefined) continue
    if (typeof value === 'object') continue
    notes.push(`${fieldLabel(key)}：${formatPreviewValue(value)}`)
  }
  return { target, changes, notes }
}

/** 依赖步骤 ID（兼容 preview 里的几种写法）。 */
export function previewDependencyIds(preview: Record<string, unknown>): string[] {
  const ids = new Set<string>()
  const fields = ['dependsOn', 'dependsOnStepId', 'dependsOnStepIds', 'dependencyStepId']
  for (const field of fields) {
    const value = preview[field]
    if (typeof value === 'string' && value !== '') ids.add(value)
    else if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string' && item !== '') ids.add(item)
    }
  }
  return [...ids]
}

/** 已处理/依赖未完成时返回禁用原因；可操作返回 null。 */
export function stepDisabledReason(step: AiStepDto, plan: AiPlanDto): string | null {
  if (step.state === 'running') return '正在执行…'
  if (step.state === 'done') return '已完成'
  if (step.state === 'cancelled') return '已取消'
  if (step.state === 'failed') return '执行失败，可重试'
  const dependencyIds = previewDependencyIds(step.preview)
  for (const dependencyId of dependencyIds) {
    const dependency = plan.steps.find((candidate) => candidate.id === dependencyId)
    if (dependency === undefined) continue
    if (dependency.state !== 'done') return '等待前置操作完成'
  }
  return null
}

/** 计划中仍可整体确认的步骤（pending 且依赖已完成）。 */
export function readyStepIds(plan: AiPlanDto): string[] {
  return plan.steps
    .filter((step) => step.state === 'pending' && stepDisabledReason(step, plan) === null)
    .map((step) => step.id)
}

export function sortMessages(messages: ChatMessageDto[]): ChatMessageDto[] {
  return [...messages].sort((a, b) => a.seq - b.seq)
}

/** 清空会话确认文案（必须与业务结果/记忆保留边界一致）。 */
export const CLEAR_SESSION_CONFIRM_TEXT =
  '只清当前会话与未确认操作；已执行的结果与长期记忆保留。'

/** 记忆清空确认文案：带条数。 */
export function memoryClearConfirmText(count: number): string {
  return `将清空全部 ${count} 条长期记忆（不可撤销）；当前会话与已执行结果不受影响。`
}
