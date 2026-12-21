import { describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { ComponentPublicInstance } from 'vue'

import CreateNoteDialog from '../../src/renderer/components/CreateNoteDialog.vue'
import { formatRepeatRule } from '../../src/shared/repeat'

type DialogWrapper = VueWrapper<ComponentPublicInstance>

function mountDialog(): DialogWrapper {
  return mount(CreateNoteDialog, {
    props: { saving: false, boardDay: '2026-12-10' },
  }) as unknown as DialogWrapper
}

function createButton(wrapper: DialogWrapper) {
  return wrapper.find('.create-dialog__button--primary')
}

async function switchToTask(wrapper: DialogWrapper): Promise<void> {
  await wrapper.find('[data-note-type="task"]').trigger('click')
}

async function fillTitle(wrapper: DialogWrapper, title: string): Promise<void> {
  await wrapper.find('#create-dialog-title').setValue(title)
}

async function expandMore(wrapper: DialogWrapper): Promise<void> {
  await wrapper.find('[data-more-toggle]').trigger('click')
}

function inputValue(wrapper: DialogWrapper, selector: string): string {
  const element = wrapper.find(selector).element as HTMLInputElement | HTMLTextAreaElement
  return element.value
}

describe('CreateNoteDialog：类型选择与字段', () => {
  it('回车创建当日便签，选词回车和 Ctrl+Enter 不提交', async () => {
    const wrapper = mountDialog()
    const field = wrapper.get('#create-dialog-body')
    await field.setValue('第一行')
    await wrapper.get('[data-place-today]').setValue(true)
    await field.trigger('keydown', { key: 'Enter', isComposing: true })
    await field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(wrapper.emitted('submit')).toBeUndefined()
    expect(inputValue(wrapper, '#create-dialog-body')).toBe('第一行\n')
    await field.setValue('第一行\n第二行')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('submit')).toEqual([[{ kind: 'plain', bodyMd: '第一行\n第二行', onBoard: true }]])
    wrapper.unmount()
  })

  it('截止时间点不要求结束时间，支持 23:59', async () => {
    const wrapper = mountDialog()
    await wrapper.get('[data-note-type="event"]').trigger('click')
    await wrapper.get('[data-event-start]').setValue('23:59')
    await wrapper.get('#create-dialog-title').setValue('交稿')
    await wrapper.get('[data-point-toggle]').setValue(true)
    expect(wrapper.find('[data-event-end]').exists()).toBe(false)
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({
      kind: 'event', input: { isPoint: true, startLocal: '2026-12-10T23:59', endLocal: '2026-12-11T00:00' },
    })
    wrapper.unmount()
  })
  it('默认是普通便签，正文为空时禁用创建并说明原因', () => {
    const wrapper = mountDialog()
    expect(wrapper.find('[data-note-type="plain"]').classes()).toContain('is-active')
    expect(wrapper.find('#create-dialog-body').exists()).toBe(true)
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('正文不能为空')
    wrapper.unmount()
  })

  it('切到独立任务出现任务名/正文/更多属性；切回普通便签不误用任务名', async () => {
    const wrapper = mountDialog()
    await wrapper.find('#create-dialog-body').setValue('共同正文')
    await switchToTask(wrapper)
    expect(wrapper.find('[data-note-type="task"]').classes()).toContain('is-active')
    expect(wrapper.find('#create-dialog-title').exists()).toBe(true)
    expect(inputValue(wrapper, '#create-dialog-task-body')).toBe('共同正文')
    await fillTitle(wrapper, '任务A')

    await wrapper.find('[data-note-type="plain"]').trigger('click')
    expect(inputValue(wrapper, '#create-dialog-body')).toBe('共同正文')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'plain',
      bodyMd: '共同正文',
    })
    wrapper.unmount()
  })

  it('任务名为空/纯空格禁用创建并就地给原因；填写后可用', async () => {
    const wrapper = mountDialog()
    await switchToTask(wrapper)
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-field-error="title"]').text()).toBe('任务名不能为空')

    await fillTitle(wrapper, '   ')
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()

    await fillTitle(wrapper, '整理错题')
    expect(wrapper.find('[data-field-error="title"]').exists()).toBe(false)
    expect(createButton(wrapper).attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('超过 200 字的任务名被就地拦住', async () => {
    const wrapper = mountDialog()
    await switchToTask(wrapper)
    await fillTitle(wrapper, '字'.repeat(201))
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-field-error="title"]').text()).toContain('200')
    wrapper.unmount()
  })

  it('更多属性默认收起，展开后出现截止/预计/优先级', async () => {
    const wrapper = mountDialog()
    await switchToTask(wrapper)
    expect(wrapper.find('#create-dialog-due').exists()).toBe(false)
    await expandMore(wrapper)
    expect(wrapper.find('#create-dialog-due').exists()).toBe(true)
    expect(wrapper.find('#create-dialog-estimate').exists()).toBe(true)
    expect(wrapper.find('[data-priority="3"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('CreateNoteDialog：非法预计工作量就地拦截', () => {
  it('0/负数/非整数给出原因并禁用创建，改成合法值后恢复', async () => {
    const wrapper = mountDialog()
    await switchToTask(wrapper)
    await fillTitle(wrapper, '整理错题')
    await expandMore(wrapper)

    for (const [value, expected] of [
      ['0', '大于 0'],
      ['-5', '大于 0'],
      ['1.5', '整数分钟'],
    ] as const) {
      await wrapper.find('#create-dialog-estimate').setValue(value)
      expect(createButton(wrapper).attributes('disabled')).toBeDefined()
      expect(wrapper.find('[data-field-error="estimateMin"]').text()).toContain(expected)
    }

    await wrapper.find('#create-dialog-estimate').setValue('120')
    expect(wrapper.find('[data-field-error="estimateMin"]').exists()).toBe(false)
    expect(createButton(wrapper).attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('快捷按钮设置预计工作量', async () => {
    const wrapper = mountDialog()
    await switchToTask(wrapper)
    await expandMore(wrapper)
    await wrapper.find('[data-quick-estimate="60"]').trigger('click')
    expect(inputValue(wrapper, '#create-dialog-estimate')).toBe('60')
    expect(wrapper.find('[data-quick-estimate="60"]').classes()).toContain('is-active')
    wrapper.unmount()
  })
})

describe('CreateNoteDialog：提交载荷', () => {
  it('普通便签走 { kind: plain, bodyMd }', async () => {
    const wrapper = mountDialog()
    await wrapper.find('#create-dialog-body').setValue('# 今日重点')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'plain',
      bodyMd: '# 今日重点',
    })
    wrapper.unmount()
  })

  it('独立任务提交规范化后的 createTask 入参', async () => {
    const wrapper = mountDialog()
    await switchToTask(wrapper)
    await fillTitle(wrapper, '  整理 Java 错题  ')
    await wrapper.find('#create-dialog-task-body').setValue('# 第一章')
    await expandMore(wrapper)
    await wrapper.find('#create-dialog-due').setValue('2026-12-15')
    await wrapper.find('#create-dialog-estimate').setValue('120')
    await wrapper.find('[data-priority="3"]').trigger('click')
    await createButton(wrapper).trigger('click')

    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'task',
      input: {
        title: '整理 Java 错题',
        bodyMd: '# 第一章',
        dueDay: '2026-12-15',
        priority: 3,
        estimateMin: 120,
      },
    })
    wrapper.unmount()
  })

  it('任务只填任务名时可选字段为 null/0', async () => {
    const wrapper = mountDialog()
    await switchToTask(wrapper)
    await fillTitle(wrapper, '只填任务名')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'task',
      input: {
        title: '只填任务名',
        bodyMd: '',
        dueDay: null,
        priority: 0,
        estimateMin: null,
      },
    })
    wrapper.unmount()
  })

  it('Esc 关闭发出 cancel；saving 时禁用创建', async () => {
    const wrapper = mountDialog()
    await wrapper.find('#create-dialog-body').setValue('正文')
    await wrapper.find('#create-dialog-body').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    wrapper.unmount()

    const savingWrapper = mount(CreateNoteDialog, {
      props: { saving: true, boardDay: '2026-12-10' },
    })
    expect(
      savingWrapper.find('.create-dialog__button--primary').attributes('disabled'),
    ).toBeDefined()
    savingWrapper.unmount()
  })
})

describe('CreateNoteDialog：便签本类型', () => {
  async function switchToBook(wrapper: DialogWrapper): Promise<void> {
    await wrapper.find('[data-note-type="book"]').trigger('click')
  }

  it('切到便签本出现本名/说明/快速列表/更多属性，没有预计工作量输入', async () => {
    const wrapper = mountDialog()
    await switchToBook(wrapper)
    expect(wrapper.find('[data-note-type="book"]').classes()).toContain('is-active')
    expect(wrapper.find('#create-dialog-title').exists()).toBe(true)
    expect(wrapper.find('#create-dialog-book-body').exists()).toBe(true)
    expect(wrapper.find('#create-dialog-quick-list').exists()).toBe(true)
    await expandMore(wrapper)
    expect(wrapper.find('#create-dialog-due').exists()).toBe(true)
    expect(wrapper.find('#create-dialog-estimate').exists()).toBe(false)
    wrapper.unmount()
  })

  it('本名为空/纯空格禁用创建并就地给原因', async () => {
    const wrapper = mountDialog()
    await switchToBook(wrapper)
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-field-error="title"]').text()).toBe('本名不能为空')

    await fillTitle(wrapper, '   ')
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()

    await fillTitle(wrapper, '数学复习')
    expect(wrapper.find('[data-field-error="title"]').exists()).toBe(false)
    expect(createButton(wrapper).attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('快速列表 3 行（含空行/前后空格）→ payload children 为 trim 后的 3 项', async () => {
    const wrapper = mountDialog()
    await switchToBook(wrapper)
    await fillTitle(wrapper, '数学复习')
    await wrapper.find('#create-dialog-book-body').setValue('期末复习')
    await wrapper.find('#create-dialog-quick-list').setValue(' 第一章 \n\n第二章\n   \n第三章 ')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'book',
      input: {
        title: '数学复习',
        bodyMd: '期末复习',
        dueDay: null,
        priority: 0,
        children: ['第一章', '第二章', '第三章'],
      },
    })
    wrapper.unmount()
  })

  it('快速列表超过 50 项就地给原因并禁用创建', async () => {
    const wrapper = mountDialog()
    await switchToBook(wrapper)
    await fillTitle(wrapper, '数学复习')
    const sixty = Array.from({ length: 51 }, (_, index) => `子任务${index}`).join('\n')
    await wrapper.find('#create-dialog-quick-list').setValue(sixty)
    expect(wrapper.find('[data-field-error="quickList"]').text()).toContain('50')
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('更多属性里的截止与优先级进入 payload', async () => {
    const wrapper = mountDialog()
    await switchToBook(wrapper)
    await fillTitle(wrapper, '数学复习')
    await expandMore(wrapper)
    await wrapper.find('#create-dialog-due').setValue('2026-12-15')
    await wrapper.find('[data-priority="3"]').trigger('click')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'book',
      input: {
        title: '数学复习',
        bodyMd: '',
        dueDay: '2026-12-15',
        priority: 3,
        children: [],
      },
    })
    wrapper.unmount()
  })
})

describe('CreateNoteDialog：重复任务类型', () => {
  async function switchToRepeat(wrapper: DialogWrapper): Promise<void> {
    await wrapper.find('[data-note-type="repeat"]').trigger('click')
  }

  it('切到重复任务：出现频率/间隔/起始日/结束日与规则预览，默认起始日=板日', async () => {
    const wrapper = mountDialog()
    await switchToRepeat(wrapper)
    expect(wrapper.find('[data-note-type="repeat"]').classes()).toContain('is-active')
    expect(wrapper.find('[data-repeat-frequency="daily"]').classes()).toContain('is-active')
    expect(wrapper.find('[data-repeat-interval]').exists()).toBe(true)
    expect((wrapper.find('[data-repeat-start-day]').element as HTMLInputElement).value).toBe(
      '2026-12-10',
    )
    expect(wrapper.find('[data-repeat-until-day]').exists()).toBe(true)
    expect(wrapper.find('[data-repeat-preview]').exists()).toBe(true)
    expect(wrapper.get('.repeat-warning').text()).toContain('未设结束日期')
    // 重复任务没有「截止日期」字段（截止由结束日期表达）。
    expect(wrapper.find('#create-dialog-due').exists()).toBe(false)
    wrapper.unmount()
  })

  it('切到每周：默认选中当前板日对应星期（2026-12-10 是周四）', async () => {
    const wrapper = mountDialog()
    await switchToRepeat(wrapper)
    await wrapper.find('[data-repeat-frequency="weekly"]').trigger('click')
    expect(wrapper.find('[data-weekday="4"]').classes()).toContain('is-active')
    expect(wrapper.findAll('.create-dialog__weekday.is-active')).toHaveLength(1)
    wrapper.unmount()
  })

  it('每日 payload：weekdays 为 []，intervalN 数字，优先级/预计进入 payload', async () => {
    const wrapper = mountDialog()
    await switchToRepeat(wrapper)
    await fillTitle(wrapper, '整理错题')
    await wrapper.find('#create-dialog-repeat-body').setValue('每天 10 分钟')
    await wrapper.find('[data-repeat-interval]').setValue('2')
    await expandMore(wrapper)
    await wrapper.find('#create-dialog-estimate').setValue('15')
    await wrapper.find('[data-priority="2"]').trigger('click')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'repeat',
      input: {
        title: '整理错题',
        bodyMd: '每天 10 分钟',
        priority: 2,
        estimateMin: 15,
        rule: {
          startDay: '2026-12-10',
          untilDay: null,
          frequency: 'daily',
          intervalN: 2,
          weekdays: [],
        },
      },
    })
    wrapper.unmount()
  })

  it('每周 payload：weekdays 升序提交，预览文案与 formatRepeatRule 一致', async () => {
    const wrapper = mountDialog()
    await switchToRepeat(wrapper)
    await fillTitle(wrapper, '周报')
    await wrapper.find('[data-repeat-frequency="weekly"]').trigger('click')
    // 默认选中周四（4）；改为选周一、周三。
    await wrapper.find('[data-weekday="4"]').trigger('click')
    await wrapper.find('[data-weekday="1"]').trigger('click')
    await wrapper.find('[data-weekday="3"]').trigger('click')
    const previewText = wrapper.find('[data-repeat-preview] .create-dialog__preview-text').text()
    expect(previewText).toBe('每周一、三')
    await createButton(wrapper).trigger('click')
    const payload = wrapper.emitted('submit')?.[0]?.[0] as {
      kind: string
      input: { rule: Parameters<typeof formatRepeatRule>[0] }
    }
    expect(payload.kind).toBe('repeat')
    expect(payload.input.rule).toMatchObject({
      frequency: 'weekly',
      intervalN: 1,
      weekdays: [1, 3],
    })
    expect(previewText).toBe(formatRepeatRule(payload.input.rule))
    wrapper.unmount()
  })

  it('校验：任务名为空、每周未选星期、间隔 0/31、结束日早于起始日 → 禁用并给原因', async () => {
    const wrapper = mountDialog()
    await switchToRepeat(wrapper)
    expect(wrapper.find('[data-field-error="title"]').text()).toBe('任务名不能为空')
    await fillTitle(wrapper, '周报')

    await wrapper.find('[data-repeat-frequency="weekly"]').trigger('click')
    await wrapper.find('[data-weekday="4"]').trigger('click')
    expect(wrapper.find('[data-field-error="weekdays"]').text()).toBe('至少选择一个星期')
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    await wrapper.find('[data-weekday="1"]').trigger('click')

    await wrapper.find('[data-repeat-interval]').setValue('0')
    expect(wrapper.find('[data-field-error="interval"]').exists()).toBe(true)
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    await wrapper.find('[data-repeat-interval]').setValue('31')
    expect(wrapper.find('[data-field-error="interval"]').exists()).toBe(true)
    await wrapper.find('[data-repeat-interval]').setValue('1')

    await wrapper.find('[data-repeat-until-day]').setValue('2026-12-09')
    expect(wrapper.find('[data-field-error="untilDay"]').text()).toBe('结束日期不能早于起始日')
    expect(createButton(wrapper).attributes('disabled')).toBeDefined()
    await wrapper.find('[data-repeat-until-day]').setValue('2026-12-31')
    expect(createButton(wrapper).attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })
})

describe('CreateNoteDialog：日程类型（含日历页限定类型）', () => {
  it('默认七类都出现（含「日程」「重复日程」「Markdown 文档」）；标题随类型变化', async () => {
    const wrapper = mountDialog()
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建便签')
    const types = wrapper.findAll('[data-note-type]').map((button) => button.attributes('data-note-type'))
    expect(types).toEqual(['plain', 'task', 'book', 'repeat', 'event', 'eventSeries', 'document'])
    const groups = wrapper.findAll('.create-group')
    expect(groups[0]?.findAll('button').map(item => item.text())).toEqual(['普通便签'])
    expect(groups[1]?.get('span').text()).toBe('任务')
    expect(groups[1]?.findAll('button').map(item => item.text())).toEqual(['独立任务', '便签本', '重复任务'])
    expect(wrapper.find('[data-note-type="event"]').text()).toBe('日程')
    expect(wrapper.find('[data-note-type="eventSeries"]').text()).toBe('重复日程')
    expect(wrapper.find('[data-note-type="document"]').text()).toBe('Markdown 文档')
    await wrapper.find('[data-note-type="event"]').trigger('click')
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建日程')
    await wrapper.find('[data-note-type="eventSeries"]').trigger('click')
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建重复日程')
    await wrapper.find('[data-note-type="document"]').trigger('click')
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建文档')
    wrapper.unmount()
  })

  it('日历页只给「日程」类型；新建态标题为「新建日程」，默认日期=板日，全天开关隐藏时分', async () => {
    const wrapper = mount(CreateNoteDialog, {
      props: { saving: false, boardDay: '2026-12-10', allowedTypes: ['event'] },
    }) as unknown as DialogWrapper
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建日程')
    expect(wrapper.findAll('[data-note-type]')).toHaveLength(1)
    expect(wrapper.find('[data-note-type="event"]').classes()).toContain('is-active')
    expect((wrapper.find('[data-event-day]').element as HTMLInputElement).value).toBe('2026-12-10')
    expect(wrapper.find('[data-event-start]').exists()).toBe(true)

    await wrapper.find('[data-event-allday]').setValue(true)
    expect(wrapper.find('[data-event-start]').exists()).toBe(false)
    expect(wrapper.find('[data-event-end]').exists()).toBe(false)
    await fillTitle(wrapper, '全天日程')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'event',
      input: {
        eventDay: '2026-12-10',
        title: '全天日程',
        allDay: true,
        startLocal: null,
        endLocal: null,
      },
    })
    wrapper.unmount()
  })

  it('定时日程 payload 含 startLocal/endLocal；结束早于开始禁用并给原因', async () => {
    const wrapper = mount(CreateNoteDialog, {
      props: { saving: false, boardDay: '2026-12-10', allowedTypes: ['event'] },
    }) as unknown as DialogWrapper
    await fillTitle(wrapper, '组会')
    await wrapper.find('[data-event-start]').setValue('14:00')
    await wrapper.find('[data-event-end]').setValue('15:30')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'event',
      input: {
        eventDay: '2026-12-10',
        title: '组会',
        allDay: false,
        startLocal: '2026-12-10T14:00',
        endLocal: '2026-12-10T15:30',
      },
    })
    wrapper.unmount()

    const invalid = mount(CreateNoteDialog, {
      props: { saving: false, boardDay: '2026-12-10', allowedTypes: ['event'] },
    }) as unknown as DialogWrapper
    await fillTitle(invalid, '组会')
    await invalid.find('[data-event-end]').setValue('08:00')
    expect(invalid.find('[data-field-error="end"]').text()).toBe('结束时间必须晚于开始时间')
    expect(invalid.find('.create-dialog__button--primary').attributes('disabled')).toBeDefined()
    invalid.unmount()
  })

  it('外部错误（日程保存失败）就地显示', () => {
    const wrapper = mount(CreateNoteDialog, {
      props: {
        saving: false,
        boardDay: '2026-12-10',
        allowedTypes: ['event'],
        error: '日程已在别处更新，已刷新',
      },
    }) as unknown as DialogWrapper
    expect(wrapper.find('[data-create-error]').text()).toBe('日程已在别处更新，已刷新')
    wrapper.unmount()
  })
})

describe('CreateNoteDialog：重复日程类型', () => {
  function mountSeries(boardDay = '2026-12-07'): DialogWrapper {
    return mount(CreateNoteDialog, {
      props: { saving: false, boardDay },
    }) as unknown as DialogWrapper
  }

  async function switchToSeries(wrapper: DialogWrapper): Promise<void> {
    await wrapper.find('[data-note-type="eventSeries"]').trigger('click')
    await wrapper.vm.$nextTick()
  }

  it('表单：名称/描述/全天/起止时刻 + 重复规则与预览（formatRepeatRule 同源）', async () => {
    const wrapper = mountSeries()
    await switchToSeries(wrapper)
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建重复日程')
    expect(wrapper.find('[data-series-allday]').exists()).toBe(true)
    expect(wrapper.find('[data-series-start]').exists()).toBe(true)
    expect(wrapper.find('[data-series-end]').exists()).toBe(true)
    expect(wrapper.find('[data-repeat-frequency="weekly"]').exists()).toBe(true)

    // 2026-12-07 是周一；切每周后默认选中周一。
    await wrapper.find('[data-repeat-frequency="weekly"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-weekday="1"]').classes()).toContain('is-active')
    expect(wrapper.find('[data-repeat-preview]').text()).toContain('每周一')
    wrapper.unmount()
  })

  it('非全天每周一 09:00–10:00 → series.createEvent 的 payload 形状', async () => {
    const wrapper = mountSeries()
    await switchToSeries(wrapper)
    await fillTitle(wrapper, '每周组会')
    await wrapper.find('#create-dialog-event-series-body').setValue('例会')
    await wrapper.find('[data-repeat-frequency="weekly"]').trigger('click')
    await wrapper.vm.$nextTick()
    await wrapper.find('[data-series-start]').setValue('09:00')
    await wrapper.find('[data-series-end]').setValue('10:00')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'eventSeries',
      input: {
        title: '每周组会',
        description: '例会',
        allDay: false,
        startLocalTime: '09:00',
        endLocalTime: '10:00',
        rule: {
          startDay: '2026-12-07',
          untilDay: null,
          frequency: 'weekly',
          intervalN: 1,
          weekdays: [1],
        },
      },
    })
    wrapper.unmount()
  })

  it('全天开关隐藏时刻；payload 起止为 null', async () => {
    const wrapper = mountSeries()
    await switchToSeries(wrapper)
    await fillTitle(wrapper, '全天重复')
    await wrapper.find('[data-series-allday]').setValue(true)
    expect(wrapper.find('[data-series-start]').exists()).toBe(false)
    expect(wrapper.find('[data-series-end]').exists()).toBe(false)
    await wrapper.find('[data-repeat-frequency="daily"]').trigger('click')
    await createButton(wrapper).trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({
      kind: 'eventSeries',
      input: { allDay: true, startLocalTime: null, endLocalTime: null },
    })
    wrapper.unmount()
  })

  it('结束时刻早于/等于开始（含跨午夜）→ 禁用并给原因', async () => {
    const wrapper = mountSeries()
    await switchToSeries(wrapper)
    await fillTitle(wrapper, '跨午夜')
    await wrapper.find('[data-series-start]').setValue('22:00')
    await wrapper.find('[data-series-end]').setValue('01:00')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-field-error="seriesEnd"]').text()).toContain('暂不支持跨午夜')
    expect(wrapper.find('.create-dialog__button--primary').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})

describe('CreateNoteDialog：Markdown 文档类型', () => {
  it('标题可空；提交 payload = {kind:document,title,bodyMd}', async () => {
    const wrapper = mountDialog() as unknown as DialogWrapper
    await wrapper.find('[data-note-type="document"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-create-dialog-title]').text()).toBe('新建文档')
    await wrapper.find('[data-doc-title]').setValue('复习提纲')
    await wrapper.find('[data-doc-body]').setValue('# 标题\n\n- 一')
    await wrapper.find('.create-dialog__button--primary').trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'document',
      title: '复习提纲',
      bodyMd: '# 标题\n\n- 一',
    })
    wrapper.unmount()
  })

  it('空标题/空正文也可创建（文档允许空内容）', async () => {
    const wrapper = mountDialog() as unknown as DialogWrapper
    await wrapper.find('[data-note-type="document"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.create-dialog__button--primary').attributes('disabled')).toBeUndefined()
    await wrapper.find('.create-dialog__button--primary').trigger('click')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toEqual({
      kind: 'document',
      title: '',
      bodyMd: '',
    })
    wrapper.unmount()
  })
})
