import { describe, expect, it } from 'vitest'

import {
  CLEAR_SESSION_CONFIRM_TEXT,
  describePreview,
  formatPreviewValue,
  memoryClearConfirmText,
  previewDependencyIds,
  readyStepIds,
  sortMessages,
  stepDisabledReason,
} from '../../src/renderer/lib/ai'
import { makeAiPlan, makeAiStep, makeChatMessage } from './testDoubles'

describe('AI 面板纯函数：消息排序与 preview 前后值', () => {
  it('消息按 seq 升序排列（不依赖入参顺序）', () => {
    const messages = [
      makeChatMessage({ id: 'b', seq: 2 }),
      makeChatMessage({ id: 'a', seq: 1 }),
      makeChatMessage({ id: 'c', seq: 3 }),
    ]
    expect(sortMessages(messages).map((message) => message.id)).toEqual(['a', 'b', 'c'])
  })

  it('before/after 对象：提取目标与前后值，翻译状态', () => {
    const description = describePreview({
      itemId: 'i1',
      title: '复习',
      expectedVersion: 3,
      before: { status: 'pending', dueDay: '2026-12-13' },
      after: { status: 'done', dueDay: '2026-12-13' },
    })
    expect(description.target).toBe('复习')
    expect(description.changes).toEqual([{ label: '状态', from: '待处理', to: '已完成' }])
  })

  it('p1r 的实际形状：before.status → after.target 合成为「状态」前后值', () => {
    const description = describePreview({
      tool: 'item.transition',
      targetItemId: 'item-1',
      docId: null,
      blockId: null,
      expectedVersion: 3,
      before: { status: 'pending', archived: false, version: 3 },
      after: { target: 'done', effectiveDay: '2026-12-13', reason: null },
    })
    expect(description.changes).toEqual([
      { label: '状态', from: '待处理', to: '已完成' },
      { label: '日期', from: '空', to: '2026-12-13' },
    ])
  })

  it('from/to 与 changes 数组写法；布尔/空值格式化', () => {
    expect(describePreview({ from: 'pending', to: 'done' }).changes).toEqual([
      { label: '状态', from: '待处理', to: '已完成' },
    ])
    const changes = describePreview({
      changes: [
        { label: '截止', from: '2026-12-13', to: '2026-12-14' },
        { field: 'archived', before: false, after: true },
      ],
    }).changes
    expect(changes).toEqual([
      { label: '截止', from: '2026-12-13', to: '2026-12-14' },
      { label: 'archived', from: '否', to: '是' },
    ])
    expect(formatPreviewValue(null)).toBe('空')
    expect(formatPreviewValue(['a', 'b'])).toBe('a、b')
  })

  it('preview 依赖 ID 兼容几种写法；已完成依赖才可确认', () => {
    expect(previewDependencyIds({ dependsOn: 'step-1' })).toEqual(['step-1'])
    expect(previewDependencyIds({ dependsOnStepIds: ['s1', 's2'] })).toEqual(['s1', 's2'])
    expect(previewDependencyIds({ dependencyStepId: 's3' })).toEqual(['s3'])

    const plan = makeAiPlan({
      steps: [
        makeAiStep({ id: 'step-1', ordinal: 1, state: 'pending' }),
        makeAiStep({
          id: 'step-2',
          ordinal: 2,
          state: 'pending',
          preview: { dependsOn: 'step-1', title: '复习' },
        }),
      ],
    })
    expect(stepDisabledReason(plan.steps[1]!, plan)).toBe('等待前置操作完成')
    expect(readyStepIds(plan)).toEqual(['step-1'])

    const donePlan = makeAiPlan({
      steps: [
        makeAiStep({ id: 'step-1', ordinal: 1, state: 'done' }),
        makeAiStep({
          id: 'step-2',
          ordinal: 2,
          state: 'pending',
          preview: { dependsOn: 'step-1' },
        }),
      ],
    })
    expect(stepDisabledReason(donePlan.steps[1]!, donePlan)).toBeNull()
    expect(readyStepIds(donePlan)).toEqual(['step-2'])
  })

  it('已处理状态给出禁用原因；清空会话/记忆文案含边界', () => {
    const plan = makeAiPlan({
      steps: [
        makeAiStep({ state: 'done' }),
        makeAiStep({ id: 'step-2', state: 'failed', errorMessage: '失败' }),
      ],
    })
    expect(stepDisabledReason(plan.steps[0]!, plan)).toBe('已完成')
    expect(stepDisabledReason(plan.steps[1]!, plan)).toBe('执行失败，可重试')
    expect(CLEAR_SESSION_CONFIRM_TEXT).toContain('只清当前会话与未确认操作')
    expect(CLEAR_SESSION_CONFIRM_TEXT).toContain('已执行的结果与长期记忆保留')
    expect(memoryClearConfirmText(3)).toContain('全部 3 条')
    expect(memoryClearConfirmText(3)).toContain('不可撤销')
  })
})
