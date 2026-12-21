import { describe, expect, it } from 'vitest'

import {
  actionsForStatus,
  isCancelledStatus,
  isDoneStatus,
  statusHint,
  statusLabel,
} from '../../src/renderer/lib/taskStatus'

describe('任务状态文案', () => {
  it('0/1/2/3 语义的状态中文', () => {
    expect(statusLabel('pending')).toBe('待处理')
    expect(statusLabel('in_progress')).toBe('部分完成')
    expect(statusLabel('done')).toBe('已完成')
    expect(statusLabel('cancelled')).toBe('已取消')
  })

  it('完成/取消态判定', () => {
    expect(isDoneStatus('done')).toBe(true)
    expect(isDoneStatus('pending')).toBe(false)
    expect(isCancelledStatus('cancelled')).toBe(true)
    expect(isCancelledStatus('done')).toBe(false)
  })
})

describe('详情面板可用操作', () => {
  it('pending：可标记完成、可取消任务', () => {
    expect(actionsForStatus('pending').map((action) => action.label)).toEqual([
      '标记完成',
      '取消任务',
    ])
    expect(actionsForStatus('pending').map((action) => action.target)).toEqual(['done', 'cancelled'])
  })

  it('done：显示撤销完成（目标 pending）', () => {
    expect(actionsForStatus('done')).toEqual([
      { target: 'pending', label: '撤销完成', kind: 'undo' },
    ])
  })

  it('cancelled：显示恢复（目标 pending）', () => {
    expect(actionsForStatus('cancelled')).toEqual([
      { target: 'pending', label: '恢复', kind: 'restore' },
    ])
  })

  it('in_progress 与 pending 的可用操作一致', () => {
    expect(actionsForStatus('in_progress').map((action) => action.target)).toEqual([
      'done',
      'cancelled',
    ])
  })

  it('每个状态都有原因说明（不可用操作的原因文字）', () => {
    for (const status of ['pending', 'in_progress', 'done', 'cancelled'] as const) {
      expect(statusHint(status).length).toBeGreaterThan(0)
    }
    expect(statusHint('done')).toContain('撤销完成')
    expect(statusHint('cancelled')).toContain('恢复')
  })
})
