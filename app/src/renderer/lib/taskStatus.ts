/**
 * 任务状态文案与详情面板可用操作（纯函数）。
 *
 * 状态来源：`BoardItemDto.statusOnDay`（该日生效状态）；本轮不提供「进行中」入口，
 * 但读模型可能返回 `in_progress`，文案与可用操作按未结束任务处理。
 */
import type { TaskStatus } from '../../shared/api'

export type TaskActionTarget = Extract<TaskStatus, 'done' | 'cancelled' | 'pending' | 'in_progress'>

export type TaskActionKind = 'complete' | 'undo' | 'cancel' | 'restore'

export interface TaskAction {
  target: TaskActionTarget
  label: string
  kind: TaskActionKind
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: '待处理',
  in_progress: '部分完成',
  done: '已完成',
  cancelled: '已取消',
}

/** 状态文案：待处理/进行中/已完成/已取消。 */
export function statusLabel(status: TaskStatus): string {
  return STATUS_LABELS[status] ?? '待处理'
}

/** 该日是否显示完成态（划线 + 勾）。 */
export function isDoneStatus(status: TaskStatus): boolean {
  return status === 'done'
}

/** 该日是否显示取消态（降透明 + 状态标签）。 */
export function isCancelledStatus(status: TaskStatus): boolean {
  return status === 'cancelled'
}

/** 详情面板可用操作：按当日状态给出可执行的目标状态与按钮文案。 */
export function actionsForStatus(status: TaskStatus): TaskAction[] {
  if (status === 'done') {
    return [{ target: 'pending', label: '撤销完成', kind: 'undo' }]
  }
  if (status === 'cancelled') {
    return [{ target: 'pending', label: '恢复', kind: 'restore' }]
  }
  return [
    { target: 'done', label: '标记完成', kind: 'complete' },
    { target: 'cancelled', label: '取消任务', kind: 'cancel' },
  ]
}

/** 不可用操作的原因说明（面板内展示，避免按钮灰掉却不知道为什么）。 */
export function statusHint(status: TaskStatus): string {
  if (status === 'done') return '已完成的任务只能撤销完成；投入与复盘不受影响。'
  if (status === 'cancelled') return '已取消的任务只能恢复为待处理。'
  if (status === 'in_progress') return '进行中的任务可标记完成或取消。'
  return '标记完成后会在原位划线；也可以取消任务。'
}
