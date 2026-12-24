import { describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { ComponentPublicInstance } from 'vue'

import TaskDetailPanel from '../../src/renderer/components/TaskDetailPanel.vue'
import { actionsForStatus, statusHint } from '../../src/renderer/lib/taskStatus'
import type { BoardItemDto, TaskStatus, WorkLogDto } from '../../src/shared/api'
import { makeBoardItem, makeDetail, makePlanBlock, makeResource, makeWorkLog } from './testDoubles'

const TODAY = '2026-12-12'

type PanelWrapper = VueWrapper<ComponentPublicInstance>

function baseItem(overrides: Partial<BoardItemDto> = {}): BoardItemDto {
  return makeBoardItem({
    id: 'task-1',
    kind: 'task',
    title: '整理 Java 错题',
    bodyMd: '# 第一章',
    dueDay: '2026-12-15',
    priority: 3,
    estimateMin: 120,
    statusOnDay: 'pending',
    ...overrides,
  })
}

function mountPanel(options: {
  section?: string
  item?: BoardItemDto
  status?: TaskStatus
  workLogs?: WorkLogDto[]
  error?: string | null
  loading?: boolean
  seriesId?: string | null
  readonly?: boolean
  saving?: boolean
  resources?: ReturnType<typeof makeResource>[]
  resourcesLoading?: boolean
  resourcesError?: string | null
  resourcesMessage?: string | null
  plannedMin?: number
  plannedBlocks?: ReturnType<typeof makePlanBlock>[]
  scheduleSaving?: boolean
  scheduleError?: string | null
  scheduleSavedToken?: number
}): PanelWrapper {
  const item = options.item ?? baseItem({ statusOnDay: options.status ?? 'pending' })
  const detail = makeDetail(item, options.workLogs ?? [])
  return mount(TaskDetailPanel, {
    props: {
      section: options.section,
      loading: options.loading ?? false,
      saving: options.saving ?? false,
      error: options.error ?? null,
      item,
      detail: {
        ...detail,
        totals: { ...detail.totals, plannedMin: options.plannedMin ?? 0 },
        plannedBlocks: options.plannedBlocks ?? [],
      },
      defaultDay: TODAY,
      today: TODAY,
      actions: actionsForStatus(options.status ?? item.statusOnDay),
      hint: statusHint(options.status ?? item.statusOnDay),
      seriesId: options.seriesId ?? null,
      readonly: options.readonly ?? false,
      resources: options.resources ?? [],
      resourcesLoading: options.resourcesLoading ?? false,
      resourcesError: options.resourcesError ?? null,
      resourcesMessage: options.resourcesMessage ?? null,
      scheduleSaving: options.scheduleSaving ?? false,
      scheduleError: options.scheduleError ?? null,
      scheduleSavedToken: options.scheduleSavedToken ?? 0,
    },
  }) as unknown as PanelWrapper
}

function inputValue(wrapper: PanelWrapper, selector: string): string {
  const element = wrapper.find(selector).element as HTMLInputElement
  return element.value
}

describe('TaskDetailPanel：顶部信息与汇总', () => {
  it('关联资源浮窗的标题和内容都拦截右键，不触发白板菜单', () => {
    const wrapper = mountPanel({section:'关联资源'})
    const canvas = document.createElement('div')
    canvas.appendChild(wrapper.element)
    let count = 0
    canvas.addEventListener('contextmenu', () => { count++ })
    for (const selector of ['[data-detail-title]', '[data-detail-resources]']) {
      const event = new MouseEvent('contextmenu', {bubbles:true, cancelable:true})
      wrapper.get(selector).element.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    expect(count).toBe(0)
    wrapper.unmount()
  })
  it('资源区：file/url 给打开按钮，markdown 提示全文窗；解除发 resourceId', async () => {
    const wrapper = mountPanel({
      resources: [
        makeResource({ id: 'r-file', kind: 'file', name: '讲义.pdf' }),
        makeResource({
          id: 'r-url',
          kind: 'url',
          name: '课程主页',
          sizeBytes: null,
          mediaType: null,
          canonicalUrl: 'https://example.com',
          docId: null,
        }),
        makeResource({
          id: 'r-md',
          kind: 'markdown',
          name: '共享正文',
          sizeBytes: null,
          mediaType: null,
          canonicalUrl: null,
          docId: 'doc-1',
        }),
      ],
    })
    expect(wrapper.findAll('[data-detail-resource]')).toHaveLength(3)
    const openButtons = wrapper.findAll('[data-detail-resource-open]')
    expect(openButtons).toHaveLength(2)
    expect(openButtons[0]?.text()).toBe('打开副本')
    expect(openButtons[1]?.text()).toBe('打开链接')
    expect(wrapper.find('[data-detail-resource-open-note]').text()).toBe('在全文窗查看')
    await openButtons[0]?.trigger('click')
    expect(wrapper.emitted('openResource')?.[0]?.[0]).toBe('r-file')
    const unlink = wrapper.find('[data-detail-resource-unlink]')
    await unlink.trigger('click')
    expect(wrapper.emitted('unlinkResource')?.[0]?.[0]).toBe('r-file')
    wrapper.unmount()

    const empty = mountPanel({ resources: [] })
    expect(empty.find('[data-detail-resources-empty]').text()).toBe('尚未关联资源')
    empty.unmount()

    const loading = mountPanel({ resourcesLoading: true })
    expect(loading.find('[data-detail-resources-loading]').exists()).toBe(true)
    loading.unmount()
  })

  it('显示任务名、状态、截止/预计/优先级', () => {
    const wrapper = mountPanel({})
    expect(wrapper.find('[data-detail-title]').text()).toBe('整理 Java 错题')
    expect(wrapper.find('[data-detail-status]').text()).toBe('待处理')
    expect(wrapper.text()).toContain('12 月 15 日')
    expect(wrapper.text()).toContain('2 小时')
    expect(wrapper.text()).toContain('高')
    wrapper.unmount()
  })

  it('汇总文案：105 → 1 小时 45 分钟；投入次数', () => {
    const workLogs = [
      makeWorkLog({ id: 'w1', minutes: 60, workDay: '2026-12-11' }),
      makeWorkLog({ id: 'w2', minutes: 45, workDay: '2026-12-12' }),
    ]
    const wrapper = mountPanel({ workLogs })
    expect(wrapper.find('[data-detail-total-min]').text()).toBe('实际投入 · 1 小时 45 分钟')
    expect(wrapper.find('[data-detail-total-count]').text()).toBe('投入次数 · 2')
    expect(wrapper.findAll('[data-work-log]')).toHaveLength(2)
    wrapper.unmount()
  })

  it('汇总 0 分钟与空复盘显示「尚未复盘」', () => {
    const wrapper = mountPanel({ workLogs: [] })
    expect(wrapper.find('[data-detail-total-min]').text()).toBe('实际投入 · 0 分钟')
    expect(wrapper.find('[data-work-logs-empty]').text()).toBe('尚未复盘')
    wrapper.unmount()
  })
})

describe('TaskDetailPanel：复盘列表', () => {
  it('列出发生日/分钟/成果/困难/下一步；分钟未填单独显示', () => {
    const workLogs = [
      makeWorkLog({
        id: 'w1',
        workDay: '2026-12-11',
        minutes: 45,
        outcome: '做完第一章',
        difficulty: '环境配置',
        nextStep: '做第二章',
      }),
      makeWorkLog({ id: 'w2', workDay: '2026-12-12', minutes: null, outcome: '只读了题' }),
    ]
    const wrapper = mountPanel({ workLogs })
    const entries = wrapper.findAll('[data-work-log]')
    expect(entries[0].text()).toContain('12 月 11 日')
    expect(entries[0].text()).toContain('45 分钟')
    expect(entries[0].text()).toContain('成果：做完第一章')
    expect(entries[0].text()).toContain('困难：环境配置')
    expect(entries[0].text()).toContain('下一步：做第二章')
    expect(entries[1].text()).toContain('分钟未填')
    wrapper.unmount()
  })
})

describe('TaskDetailPanel：记录投入表单', () => {
  it('全空时禁用提交并给出原因；默认发生日为当前板日且 max=今天', () => {
    const wrapper = mountPanel({})
    expect(wrapper.find('[data-record-submit]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-record-error="content"]').text()).toContain('至少填写')
    expect(inputValue(wrapper, '[data-record-work-day]')).toBe(TODAY)
    expect(wrapper.find('[data-record-work-day]').attributes('max')).toBe(TODAY)
    wrapper.unmount()
  })

  it('填写分钟或任一文本后可用，提交 payload 形状正确', async () => {
    const wrapper = mountPanel({})
    await wrapper.find('[data-record-work-day]').setValue(TODAY)
    await wrapper.find('[data-record-minutes]').setValue('45')
    await wrapper.find('[data-record-outcome]').setValue('  完成第一章  ')
    await wrapper.find('[data-record-difficulty]').setValue('环境配置')
    await wrapper.find('[data-record-next-step]').setValue('做第二章')
    expect(wrapper.find('[data-record-submit]').attributes('disabled')).toBeUndefined()

    await wrapper.find('[data-record-submit]').trigger('click')
    expect(wrapper.emitted('record')?.[0]?.[0]).toEqual({
      itemId: 'task-1',
      workDay: TODAY,
      minutes: 45,
      outcome: '完成第一章',
      difficulty: '环境配置',
      nextStep: '做第二章',
    })
    wrapper.unmount()
  })

  it('发生日晚于今天就地报错并禁用提交', async () => {
    const wrapper = mountPanel({})
    await wrapper.find('[data-record-work-day]').setValue('2026-12-13')
    expect(wrapper.find('[data-record-error="workDay"]').text()).toBe('发生日不能晚于今天')
    expect(wrapper.find('[data-record-submit]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('清空表单后重新打开同一事项仍保留默认日期；切换事项时重置', async () => {
    const wrapper = mountPanel({})
    await wrapper.find('[data-record-minutes]').setValue('45')
    await wrapper.setProps({ item: baseItem({ id: 'task-2' }) })
    expect(inputValue(wrapper, '[data-record-minutes]')).toBe('')
    expect(inputValue(wrapper, '[data-record-work-day]')).toBe(TODAY)
    wrapper.unmount()
  })
})

describe('TaskDetailPanel：状态操作按钮', () => {
  it('pending 显示「标记完成」「取消任务」，点击发出目标状态', async () => {
    const wrapper = mountPanel({ status: 'pending' })
    const actions = wrapper.findAll('[data-action]')
    expect(actions.map((button) => button.text())).toEqual(['标记完成', '取消任务'])
    await actions[0].trigger('click')
    expect(wrapper.emitted('transition')?.[0]?.[0]).toBe('done')
    wrapper.unmount()
  })

  it('done 只显示「撤销完成」；cancelled 只显示「恢复」', async () => {
    const done = mountPanel({ status: 'done' })
    expect(done.findAll('[data-action]').map((button) => button.text())).toEqual(['撤销完成'])
    await done.find('[data-action]').trigger('click')
    expect(done.emitted('transition')?.[0]?.[0]).toBe('pending')
    done.unmount()

    const cancelled = mountPanel({ status: 'cancelled' })
    expect(cancelled.findAll('[data-action]').map((button) => button.text())).toEqual(['恢复'])
    await cancelled.find('[data-action]').trigger('click')
    expect(cancelled.emitted('transition')?.[0]?.[0]).toBe('pending')
    cancelled.unmount()
  })

  it('done 状态显示已完成与原因说明', () => {
    const wrapper = mountPanel({ status: 'done' })
    expect(wrapper.find('[data-detail-status]').text()).toBe('已完成')
    expect(wrapper.find('[data-detail-hint]').text()).toContain('撤销完成')
    wrapper.unmount()
  })

  it('loading / error 状态就地展示', () => {
    const loading = mountPanel({ loading: true })
    expect(loading.find('[data-detail-loading]').text()).toContain('正在读取详情')
    loading.unmount()

    const failed = mountPanel({ error: '数据库忙，请重试' })
    expect(failed.find('[data-detail-error]').text()).toBe('数据库忙，请重试')
    failed.unmount()
  })

  it('Esc 关闭面板', async () => {
    const wrapper = mountPanel({})
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('TaskDetailPanel：重复任务与删除本次', () => {
  function repeatItem(overrides: Partial<BoardItemDto> = {}): BoardItemDto {
    return baseItem({
      id: 'repeat-1',
      kind: 'repeat',
      title: '每周整理错题',
      repeatLabel: '每周一、三',
      seriesId: 'series-1',
      ...overrides,
    })
  }

  it('重复任务显示规则标签；普通任务不显示', () => {
    const wrapper = mountPanel({ item: repeatItem(), seriesId: 'series-1' })
    expect(wrapper.find('[data-detail-repeat-rule]').text()).toBe('重复规则 · 每周一、三')
    wrapper.unmount()

    const task = mountPanel({})
    expect(task.find('[data-detail-repeat-rule]').exists()).toBe(false)
    task.unmount()
  })

  it('repeatLabel 缺失时规则显示「自定义」且仍可删除', () => {
    const wrapper = mountPanel({ item: repeatItem({ repeatLabel: null }), seriesId: 'series-1' })
    expect(wrapper.find('[data-detail-repeat-rule]').text()).toBe('重复规则 · 自定义')
    expect(wrapper.find('[data-skip-button]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('「删除本次」只在重复任务出现', () => {
    const repeat = mountPanel({ item: repeatItem(), seriesId: 'series-1' })
    expect(repeat.find('[data-skip-button]').exists()).toBe(true)
    repeat.unmount()

    const task = mountPanel({})
    expect(task.find('[data-skip-button]').exists()).toBe(false)
    task.unmount()
  })

  it('点击后二次确认「删除这一次？后续仍会按规则出现」；取消不调用 skip', async () => {
    const wrapper = mountPanel({ item: repeatItem(), seriesId: 'series-1' })
    await wrapper.find('[data-skip-button]').trigger('click')
    expect(wrapper.find('[data-skip-confirm-text]').text()).toBe(
      '删除这一次？后续仍会按规则出现',
    )
    await wrapper.find('[data-skip-cancel]').trigger('click')
    expect(wrapper.find('[data-skip-confirm]').exists()).toBe(false)
    expect(wrapper.emitted('skip')).toBeUndefined()
    wrapper.unmount()
  })

  it('确认后发出 skip', async () => {
    const wrapper = mountPanel({ item: repeatItem(), seriesId: 'series-1' })
    await wrapper.find('[data-skip-button]').trigger('click')
    await wrapper.find('[data-skip-confirm-yes]').trigger('click')
    expect(wrapper.emitted('skip')).toHaveLength(1)
    wrapper.unmount()
  })

  it('重复任务恢复完成/取消按钮，不再显示「后续版本提供」说明', () => {
    const wrapper = mountPanel({ item: repeatItem(), seriesId: 'series-1' })
    const actions = wrapper.findAll('[data-action]').map((button) => button.text())
    expect(actions).toEqual(['标记完成', '取消任务'])
    expect(wrapper.find('[data-repeat-action-hint]').exists()).toBe(false)
    expect(wrapper.find('[data-skip-button]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('缺少 seriesId 时按钮禁用并提示原因', () => {
    const wrapper = mountPanel({ item: repeatItem(), seriesId: null })
    expect(wrapper.find('[data-skip-button]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-skip-unavailable]').text()).toContain('缺少重复规则信息')
    wrapper.unmount()
  })
})

describe('TaskDetailPanel：归档只读', () => {
  it('只读模式显示 banner，不提供记录与状态操作', () => {
    const wrapper = mountPanel({
      item: baseItem({ statusOnDay: 'done', status: 'done' }),
      readonly: true,
    })
    expect(wrapper.find('[data-detail-readonly]').text()).toBe('已归档 · 只读')
    expect(wrapper.find('[data-record-submit]').exists()).toBe(false)
    expect(wrapper.find('[data-action]').exists()).toBe(false)
    expect(wrapper.find('[data-skip-button]').exists()).toBe(false)
    // 只读仍展示汇总与复盘。
    expect(wrapper.find('[data-detail-total-min]').exists()).toBe(true)
    expect(wrapper.find('[data-work-logs-empty]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('非只读不显示 banner，也没有恢复/删除入口（防误删落点只在归档页）', () => {
    const wrapper = mountPanel({})
    expect(wrapper.find('[data-detail-readonly]').exists()).toBe(false)
    expect(wrapper.find('[data-restore-button]').exists()).toBe(false)
    expect(wrapper.find('[data-delete-button]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('恢复：直接发出 restore，并说明会回到活动集/变回「待处理」/保留投入与复盘', async () => {
    const wrapper = mountPanel({
      item: baseItem({ statusOnDay: 'done', status: 'done', archived: true }),
      readonly: true,
    })
    const hint = wrapper.find('[data-restore-hint]').text()
    expect(hint).toContain('回到活动集')
    expect(hint).toContain('变回「待处理」')
    expect(hint).toContain('投入与复盘保留')
    // D-021：恢复不挪卡，不能承诺一定出现在便签框。
    expect(hint).not.toContain('便签框')
    await wrapper.find('[data-restore-button]').trigger('click')
    expect(wrapper.emitted('restore')).toHaveLength(1)
    wrapper.unmount()
  })

  it('删除：必须先二次确认；取消不调用 delete，确认后发出 delete', async () => {
    const wrapper = mountPanel({
      item: baseItem({ statusOnDay: 'done', status: 'done', archived: true }),
      readonly: true,
    })
    expect(wrapper.find('[data-delete-confirm]').exists()).toBe(false)
    await wrapper.find('[data-delete-button]').trigger('click')
    expect(wrapper.find('[data-delete-confirm-text]').text()).toContain('永久删除')
    expect(wrapper.find('[data-delete-confirm-text]').text()).toContain('投入与复盘')
    expect(wrapper.find('[data-delete-confirm-text]').text()).toContain('无法恢复')

    await wrapper.find('[data-delete-cancel]').trigger('click')
    expect(wrapper.find('[data-delete-confirm]').exists()).toBe(false)
    expect(wrapper.emitted('delete')).toBeUndefined()

    await wrapper.find('[data-delete-button]').trigger('click')
    await wrapper.find('[data-delete-confirm-yes]').trigger('click')
    expect(wrapper.emitted('delete')).toHaveLength(1)
    wrapper.unmount()
  })

  it('操作期间（saving）恢复/删除按钮禁用', () => {
    const wrapper = mountPanel({
      item: baseItem({ statusOnDay: 'done', status: 'done', archived: true }),
      readonly: true,
      saving: true,
    })
    expect(wrapper.find('[data-restore-button]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-delete-button]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})

describe('TaskDetailPanel：期限、三项时长与任务端排期', () => {
  it('设置/清除期限分别发 updateDeadline；空输入就地提示', async () => {
    const wrapper = mountPanel({
      item: baseItem({ dueDay: '2026-12-20' }),
    })
    expect(wrapper.find('[data-detail-deadline-current]').text()).toContain('12 月 20 日')
    await wrapper.find('[data-detail-deadline-clear]').trigger('click')
    expect(wrapper.emitted('updateDeadline')?.[0]?.[0]).toBeNull()
    wrapper.unmount()

    const noDue = mountPanel({ item: baseItem({ dueDay: null }) })
    await noDue.find('[data-detail-deadline-edit]').trigger('click')
    await noDue.find('[data-detail-deadline-input]').setValue('2026-12-25')
    await noDue.find('[data-detail-deadline-save]').trigger('click')
    expect(noDue.emitted('updateDeadline')?.[0]?.[0]).toBe('2026-12-25')
    noDue.unmount()

    const empty = mountPanel({ item: baseItem({ dueDay: null }) })
    await empty.find('[data-detail-deadline-edit]').trigger('click')
    await empty.find('[data-detail-deadline-input]').setValue('')
    await empty.find('[data-detail-deadline-save]').trigger('click')
    expect(empty.emitted('updateDeadline')).toBeUndefined()
    expect(empty.find('[data-detail-deadline-error]').text()).toContain('请选择日期')
    empty.unmount()
  })

  it('预计/已安排/实际分开显示；plannedBlocks 列出时段并标跨日', () => {
    const wrapper = mountPanel({
      item: baseItem({ estimateMin: 120 }),
      workLogs: [makeWorkLog({ id: 'w1', minutes: 105 })],
      plannedMin: 60,
      plannedBlocks: [
        makePlanBlock({ id: 'b1', startLocal: '2026-12-12T09:00', endLocal: '2026-12-12T10:00' }),
        makePlanBlock({ id: 'b2', startLocal: '2026-12-12T22:00', endLocal: '2026-12-13T01:00' }),
      ],
    })
    expect(wrapper.find('[data-detail-total-estimate]').text()).toContain('预计 · 2 小时')
    expect(wrapper.find('[data-detail-total-planned]').text()).toContain('已安排 · 1 小时')
    expect(wrapper.find('[data-detail-total-actual]').text()).toContain('实际投入 · 1 小时 45 分钟')
    const blocks = wrapper.findAll('[data-detail-block]')
    expect(blocks).toHaveLength(2)
    expect(blocks[0]?.find('.task-detail__block-time').text()).toBe('12-12 09:00 – 10:00')
    expect(blocks[1]?.find('[data-detail-block-cross]').text()).toBe('跨日')
    expect(blocks[1]?.text()).toContain('12-12 22:00 – 12-13 01:00')
    wrapper.unmount()
  })

  it('安排表单：校验精确到分钟，合法提交 payload，saved token 关闭', async () => {
    const wrapper = mountPanel({
      item: baseItem(),
      scheduleSaving: false,
    })
    await wrapper.find('[data-detail-schedule-toggle]').trigger('click')
    await wrapper.find('[data-detail-schedule-day]').setValue('2026-12-13')
    await wrapper.find('[data-detail-schedule-start]').setValue('08:30')
    await wrapper.find('[data-detail-schedule-end]').setValue('10:05')
    await wrapper.find('[data-detail-schedule-save]').trigger('click')
    expect(wrapper.emitted('scheduleBlock')?.[0]?.[0]).toEqual({
      startLocal: '2026-12-13T08:30',
      endLocal: '2026-12-13T10:05',
    })

    await wrapper.find('[data-detail-schedule-end]').setValue('08:30')
    await wrapper.find('[data-detail-schedule-save]').trigger('click')
    expect(wrapper.emitted('scheduleBlock')).toHaveLength(1)
    expect(wrapper.find('[data-detail-schedule-error]').text()).toContain('结束时间必须晚于开始时间')

    await wrapper.setProps({ scheduleSavedToken: 1 })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-detail-schedule-form]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('排期失败显示父级原因且表单不关闭；保存中禁用', async () => {
    const wrapper = mountPanel({
      item: baseItem(),
      scheduleSaving: false,
    })
    await wrapper.find('[data-detail-schedule-toggle]').trigger('click')
    await wrapper.find('[data-detail-schedule-day]').setValue('2026-12-13')
    await wrapper.find('[data-detail-schedule-start]').setValue('09:00')
    await wrapper.find('[data-detail-schedule-end]').setValue('10:00')
    await wrapper.find('[data-detail-schedule-save]').trigger('click')
    expect(wrapper.emitted('scheduleBlock')).toHaveLength(1)

    await wrapper.setProps({ scheduleError: '时间块与已有安排冲突' })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-detail-schedule-form]').exists()).toBe(true)
    expect(wrapper.find('[data-detail-schedule-error]').text()).toBe('时间块与已有安排冲突')

    await wrapper.setProps({ scheduleSaving: true })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-detail-schedule-save]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})

it('白板分项浮窗只打开指定操作，独立复盘不要求填写时长', async () => {
  const wrapper = mountPanel({})
  await wrapper.setProps({ section: '状态' })
  expect(wrapper.find('[data-record-submit]').exists()).toBe(false)
  const partial = wrapper.findAll('button').find(b => b.text() === '部分完成')!
  await partial.trigger('click')
  expect(wrapper.emitted('transition')).toEqual([['in_progress']])
  await wrapper.setProps({ section: '复盘' })
  await wrapper.get('textarea[aria-label="总结或感想"]').setValue('顺利完成')
  await wrapper.get('.reflection button').trigger('click')
  expect(wrapper.emitted('record')?.[0]?.[0]).toMatchObject({ itemId: 'task-1', outcome: '顺利完成' })
  await wrapper.setProps({ section: '优先级' })
  await wrapper.findAll('button').find(b => b.text() === '高')!.trigger('click')
  expect(wrapper.emitted('priority')).toEqual([[3]])
  wrapper.unmount()
})
