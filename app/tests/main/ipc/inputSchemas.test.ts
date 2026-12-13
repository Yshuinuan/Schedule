import { describe, expect, it } from 'vitest'

import {
  addChildSchema,
  aiConfirmSchema,
  aiSendSchema,
  aiSetApiKeySchema,
  aiStepSchema,
  archiveDocumentSchema,
  archiveItemCommandSchema,
  bookIdSchema,
  calendarRangeSchema,
  confirmBookDoneSchema,
  createBookSchema,
  createEventSeriesSchema,
  createLinkedNoteSchema,
  createPlainNoteSchema,
  decorListSchema,
  decorSaveTodaySchema,
  createRepeatSchema,
  createTaskSchema,
  deleteBlockSchema,
  deleteEventSchema,
  eventLinkedNotesSchema,
  eventUnlinkNoteSchema,
  itemIdSchema,
  MAX_BODY_MD_LENGTH,
  memoryAddSchema,
  memoryUpdateSchema,
  moveCardSchema,
  placeCardSchema,
  placeDocumentSchema,
  recordSchema,
  removeCardSchema,
  removeDocumentSchema,
  resizeCardSchema,
  linkResourceSchema,
  resourceAddUrlSchema,
  resourceDeleteSchema,
  resourceListForItemSchema,
  resourceListLinksSchema,
  resourceListSchema,
  resourceOpenSchema,
  resourceSearchSchema,
  saveBlockSchema,
  saveDocumentSchema,
  saveEventSchema,
  seriesSkipSchema,
  presetApplyToDaySchema,
  presetRemoveSchema,
  presetSaveSchema,
  settingsSetDefaultPresetSchema,
  timerDurationsSchema,
  timerTogglesSchema,
  transitionSchema,
  updateDeadlineSchema,
  zoneInputSchema,
  zoneListSchema,
  zoneReplaceDaySchema,
} from '../../../src/main/ipc/handlers/inputSchemas'

/**
 * IPC 入参 schema：格式/范围在 router 前置校验（失败 → INVALID_INPUT），
 * 业务规则（夹紧、版本）留给服务层。这里不加载 Electron，只测纯 schema。
 */

describe('createPlainNoteSchema', () => {
  it('接受正文', () => {
    const parsed = createPlainNoteSchema.safeParse({ bodyMd: '复习坐标变换' })
    expect(parsed.success).toBe(true)
  })

  it('拒绝超长正文与非字符串', () => {
    expect(createPlainNoteSchema.safeParse({ bodyMd: 'x'.repeat(MAX_BODY_MD_LENGTH + 1) }).success).toBe(
      false,
    )
    expect(createPlainNoteSchema.safeParse({ bodyMd: 123 }).success).toBe(false)
    expect(createPlainNoteSchema.safeParse({}).success).toBe(false)
  })
})

describe('placeCardSchema', () => {
  it('接受合法日期与有限坐标（允许超界值，服务层夹紧）', () => {
    const parsed = placeCardSchema.safeParse({
      day: '2026-12-10',
      itemId: 'item-1',
      x: -0.2,
      y: 1.5,
      w: 1.9,
      h: 0.001,
    })
    expect(parsed.success).toBe(true)
  })

  it('拒绝非法日期、无限数字、字符串数字与缺失字段', () => {
    expect(
      placeCardSchema.safeParse({ day: '2026-02-30', itemId: 'i', x: 0, y: 0, w: 1, h: 1 })
        .success,
    ).toBe(false)
    expect(
      placeCardSchema.safeParse({
        day: '2026-12-10',
        itemId: 'i',
        x: Number.POSITIVE_INFINITY,
        y: 0,
        w: 1,
        h: 1,
      }).success,
    ).toBe(false)
    expect(
      placeCardSchema.safeParse({ day: '2026-12-10', itemId: 'i', x: '0', y: 0, w: 1, h: 1 })
        .success,
    ).toBe(false)
    expect(placeCardSchema.safeParse({ day: '2026-12-10', itemId: 'i' }).success).toBe(false)
  })
})

describe('moveCardSchema / removeCardSchema', () => {
  it('move 要求正版本号与有限坐标', () => {
    expect(
      moveCardSchema.safeParse({ cardId: 'c1', x: 0.1, y: 0.2, expectedVersion: 1 }).success,
    ).toBe(true)
    expect(
      moveCardSchema.safeParse({ cardId: 'c1', x: 0.1, y: 0.2, expectedVersion: 0 }).success,
    ).toBe(false)
    expect(
      moveCardSchema.safeParse({ cardId: 'c1', x: 0.1, y: 0.2, expectedVersion: 1.5 }).success,
    ).toBe(false)
  })

  it('remove 要求合法日期与非空事项 ID', () => {
    expect(removeCardSchema.safeParse({ day: '2026-12-10', itemId: 'item-1' }).success).toBe(true)
    expect(removeCardSchema.safeParse({ day: '2026-12-10', itemId: '' }).success).toBe(false)
    expect(removeCardSchema.safeParse({ day: 'not-a-day', itemId: 'item-1' }).success).toBe(false)
  })
})

describe('createTaskSchema', () => {
  it('接受完整入参与最小入参（title），可选字段可省略/为 null', () => {
    expect(
      createTaskSchema.safeParse({
        title: '复习第三章',
        bodyMd: '正文',
        dueDay: '2026-02-28',
        priority: 2,
        estimateMin: 60,
      }).success,
    ).toBe(true)
    expect(createTaskSchema.safeParse({ title: '只填标题' }).success).toBe(true)
    expect(
      createTaskSchema.safeParse({ title: '可空字段', dueDay: null, estimateMin: null }).success,
    ).toBe(true)
    // trim 后 200 字合法（原值可带首尾空格）。
    expect(
      createTaskSchema.safeParse({ title: `  ${'任'.repeat(200)}  ` }).success,
    ).toBe(true)
  })

  it('拒绝空/纯空格/超 200 字标题与非字符串标题', () => {
    for (const title of ['', '   ', '\t\n']) {
      expect(createTaskSchema.safeParse({ title }).success).toBe(false)
    }
    expect(createTaskSchema.safeParse({ title: '任'.repeat(201) }).success).toBe(false)
    expect(createTaskSchema.safeParse({ title: 123 }).success).toBe(false)
    expect(createTaskSchema.safeParse({}).success).toBe(false)
  })

  it('拒绝非法 dueDay、priority、estimateMin 组合', () => {
    for (const dueDay of ['2026-02-30', '2026-2-3', '2026-13-01']) {
      expect(createTaskSchema.safeParse({ title: 't', dueDay }).success).toBe(false)
    }
    for (const priority of [4, -1, 1.5]) {
      expect(createTaskSchema.safeParse({ title: 't', priority }).success).toBe(false)
    }
    for (const estimateMin of [0, -5, 1.5, 10_001]) {
      expect(createTaskSchema.safeParse({ title: 't', estimateMin }).success).toBe(false)
    }
    // 合法档位与边界。
    expect(createTaskSchema.safeParse({ title: 't', priority: 0 }).success).toBe(true)
    expect(createTaskSchema.safeParse({ title: 't', priority: 3 }).success).toBe(true)
    expect(createTaskSchema.safeParse({ title: 't', estimateMin: 1 }).success).toBe(true)
    expect(createTaskSchema.safeParse({ title: 't', estimateMin: 10_000 }).success).toBe(true)
  })
})

describe('transitionSchema', () => {
  it('接受合法状态变更入参（reason 可省略）', () => {
    expect(
      transitionSchema.safeParse({
        itemId: 'task-1',
        target: 'done',
        effectiveDay: '2026-12-10',
        expectedVersion: 1,
      }).success,
    ).toBe(true)
    expect(
      transitionSchema.safeParse({
        itemId: 'task-1',
        target: 'pending',
        effectiveDay: '2026-12-09',
        expectedVersion: 2,
        reason: '撤销完成',
      }).success,
    ).toBe(true)
  })

  it('拒绝非法 target / 日期 / 版本号 / 缺失 itemId', () => {
    const base = {
      itemId: 'task-1',
      target: 'done',
      effectiveDay: '2026-12-10',
      expectedVersion: 1,
    }
    expect(transitionSchema.safeParse({ ...base, target: 'unknown' }).success).toBe(false)
    expect(transitionSchema.safeParse({ ...base, effectiveDay: '2026-02-30' }).success).toBe(false)
    expect(transitionSchema.safeParse({ ...base, effectiveDay: '2026-2-3' }).success).toBe(false)
    expect(transitionSchema.safeParse({ ...base, expectedVersion: 0 }).success).toBe(false)
    expect(transitionSchema.safeParse({ ...base, expectedVersion: 1.5 }).success).toBe(false)
    expect(transitionSchema.safeParse({ ...base, itemId: '' }).success).toBe(false)
  })
})

describe('recordSchema', () => {
  it('接受 minutes 的 null / 0 / 1440 与可选文本', () => {
    for (const minutes of [null, 0, 1440, undefined]) {
      expect(
        recordSchema.safeParse({ itemId: 'task-1', workDay: '2026-12-10', minutes }).success,
      ).toBe(true)
    }
    expect(
      recordSchema.safeParse({
        itemId: 'task-1',
        workDay: '2026-12-10',
        minutes: 60,
        activity: '刷题',
        outcome: '掌握',
        difficulty: '步骤易错',
        nextStep: '下一章',
      }).success,
    ).toBe(true)
  })

  it('拒绝越界/非整数 minutes、非法 workDay 与超长文本', () => {
    const base = { itemId: 'task-1', workDay: '2026-12-10' }
    for (const minutes of [-1, 1441, 1.5]) {
      expect(recordSchema.safeParse({ ...base, minutes }).success).toBe(false)
    }
    expect(recordSchema.safeParse({ ...base, workDay: '2026-02-30' }).success).toBe(false)
    expect(recordSchema.safeParse({ ...base, workDay: '2026-2-3' }).success).toBe(false)
    expect(recordSchema.safeParse({ ...base, activity: 'x'.repeat(2001) }).success).toBe(false)
    expect(recordSchema.safeParse({ ...base, nextStep: 'x'.repeat(2001) }).success).toBe(false)
  })
})

describe('itemIdSchema', () => {
  it('detail 的 itemId 入参要求非空字符串', () => {
    expect(itemIdSchema.safeParse('task-1').success).toBe(true)
    expect(itemIdSchema.safeParse('').success).toBe(false)
    expect(itemIdSchema.safeParse(123).success).toBe(false)
  })
})

describe('createBookSchema', () => {
  it('接受最小入参与完整入参（快速列表可省略/为空数组）', () => {
    expect(createBookSchema.safeParse({ title: '数学复习' }).success).toBe(true)
    expect(
      createBookSchema.safeParse({
        title: '数学复习',
        bodyMd: '说明',
        dueDay: '2026-02-28',
        priority: 2,
        children: ['第一章', '第二章'],
      }).success,
    ).toBe(true)
    expect(createBookSchema.safeParse({ title: '空本', children: [] }).success).toBe(true)
  })

  it('拒绝空/超长标题、空子任务项、超 50 项与非法日期/优先级', () => {
    expect(createBookSchema.safeParse({ title: '' }).success).toBe(false)
    expect(createBookSchema.safeParse({ title: '   ' }).success).toBe(false)
    expect(createBookSchema.safeParse({ title: '任'.repeat(201) }).success).toBe(false)
    expect(createBookSchema.safeParse({ title: '本', children: ['第一章', ''] }).success).toBe(false)
    expect(
      createBookSchema.safeParse({ title: '本', children: ['   '] }).success,
    ).toBe(false)
    expect(
      createBookSchema.safeParse({
        title: '本',
        children: Array.from({ length: 51 }, (_, index) => `第${index + 1}项`),
      }).success,
    ).toBe(false)
    expect(createBookSchema.safeParse({ title: '本', dueDay: '2026-02-30' }).success).toBe(false)
    expect(createBookSchema.safeParse({ title: '本', priority: 4 }).success).toBe(false)
  })
})

describe('addChildSchema / confirmBookDoneSchema / bookIdSchema', () => {
  it('addChild 要求非空 bookId 与 trim 后非空标题', () => {
    expect(addChildSchema.safeParse({ bookId: 'book-1', title: '子任务' }).success).toBe(true)
    expect(addChildSchema.safeParse({ bookId: '', title: '子任务' }).success).toBe(false)
    expect(addChildSchema.safeParse({ bookId: 'book-1', title: '   ' }).success).toBe(false)
  })

  it('confirmDone 要求正版本号与非负整数 confirmedRemaining', () => {
    expect(
      confirmBookDoneSchema.safeParse({
        bookId: 'book-1',
        expectedVersion: 1,
        confirmedRemaining: 0,
      }).success,
    ).toBe(true)
    expect(
      confirmBookDoneSchema.safeParse({
        bookId: 'book-1',
        expectedVersion: 0,
        confirmedRemaining: 0,
      }).success,
    ).toBe(false)
    expect(
      confirmBookDoneSchema.safeParse({
        bookId: 'book-1',
        expectedVersion: 1,
        confirmedRemaining: -1,
      }).success,
    ).toBe(false)
    expect(
      confirmBookDoneSchema.safeParse({
        bookId: 'book-1',
        expectedVersion: 1,
        confirmedRemaining: 1.5,
      }).success,
    ).toBe(false)
  })

  it('bookIdSchema 要求非空字符串', () => {
    expect(bookIdSchema.safeParse('book-1').success).toBe(true)
    expect(bookIdSchema.safeParse('').success).toBe(false)
  })
})

describe('createRepeatSchema / seriesSkipSchema', () => {
  const dailyRule = {
    startDay: '2026-12-10',
    untilDay: null,
    frequency: 'daily',
    intervalN: 1,
    weekdays: [],
  } as const

  it('接受 daily / weekly 合法规则与可选字段', () => {
    expect(createRepeatSchema.safeParse({ title: '每日复习', rule: dailyRule }).success).toBe(true)
    expect(
      createRepeatSchema.safeParse({
        title: '每周一三',
        bodyMd: '正文',
        priority: 2,
        estimateMin: 30,
        rule: { ...dailyRule, frequency: 'weekly', weekdays: [1, 3] },
      }).success,
    ).toBe(true)
    expect(
      createRepeatSchema.safeParse({ title: '有截止', rule: { ...dailyRule, untilDay: '2026-12-20' } })
        .success,
    ).toBe(true)
  })

  it('拒绝非法规则结构（intervalN 0、星期越界、缺 rule、结束日非法）', () => {
    expect(
      createRepeatSchema.safeParse({ title: 't', rule: { ...dailyRule, intervalN: 0 } }).success,
    ).toBe(false)
    expect(
      createRepeatSchema.safeParse({ title: 't', rule: { ...dailyRule, intervalN: 1.5 } }).success,
    ).toBe(false)
    expect(
      createRepeatSchema.safeParse({
        title: 't',
        rule: { ...dailyRule, frequency: 'weekly', weekdays: [7] },
      }).success,
    ).toBe(false)
    expect(
      createRepeatSchema.safeParse({
        title: 't',
        rule: { ...dailyRule, untilDay: '2026-02-30' },
      }).success,
    ).toBe(false)
    expect(createRepeatSchema.safeParse({ title: 't' }).success).toBe(false)
    expect(createRepeatSchema.safeParse({ title: '', rule: dailyRule }).success).toBe(false)
    expect(
      createRepeatSchema.safeParse({ title: 't', priority: 4, rule: dailyRule }).success,
    ).toBe(false)
    expect(
      createRepeatSchema.safeParse({ title: 't', estimateMin: 0, rule: dailyRule }).success,
    ).toBe(false)
  })

  it('seriesSkipSchema 要求非空 seriesId 与合法发生日', () => {
    expect(
      seriesSkipSchema.safeParse({ seriesId: 'series-1', originDay: '2026-12-10' }).success,
    ).toBe(true)
    expect(seriesSkipSchema.safeParse({ seriesId: '', originDay: '2026-12-10' }).success).toBe(
      false,
    )
    expect(
      seriesSkipSchema.safeParse({ seriesId: 'series-1', originDay: '2026-2-3' }).success,
    ).toBe(false)
  })
})

describe('archiveItemCommandSchema（item.restore / item.delete）', () => {
  it('要求非空 itemId 与正整数 expectedVersion', () => {
    expect(
      archiveItemCommandSchema.safeParse({ itemId: 'task-1', expectedVersion: 1 }).success,
    ).toBe(true)
    expect(archiveItemCommandSchema.safeParse({ itemId: '', expectedVersion: 1 }).success).toBe(
      false,
    )
    expect(archiveItemCommandSchema.safeParse({ itemId: 'task-1', expectedVersion: 0 }).success).toBe(
      false,
    )
    expect(
      archiveItemCommandSchema.safeParse({ itemId: 'task-1', expectedVersion: 1.5 }).success,
    ).toBe(false)
    expect(archiveItemCommandSchema.safeParse({ itemId: 'task-1' }).success).toBe(false)
  })
})

describe('calendarRangeSchema / saveEventSchema / deleteEventSchema', () => {
  it('range 要求两个合法本地日期', () => {
    expect(
      calendarRangeSchema.safeParse({ startDay: '2026-12-10', endDay: '2026-12-12' }).success,
    ).toBe(true)
    expect(
      calendarRangeSchema.safeParse({ startDay: '2026-02-30', endDay: '2026-12-12' }).success,
    ).toBe(false)
  })

  it('saveEvent 接受新建两态与改期（id + expectedVersion）', () => {
    expect(
      saveEventSchema.safeParse({ eventDay: '2026-12-10', title: '全天', allDay: true }).success,
    ).toBe(true)
    expect(
      saveEventSchema.safeParse({
        eventDay: '2026-12-10',
        title: '定时',
        allDay: false,
        startLocal: '2026-12-10T09:00',
        endLocal: '2026-12-10T10:00',
      }).success,
    ).toBe(true)
    expect(
      saveEventSchema.safeParse({
        id: 'event-1',
        expectedVersion: 1,
        eventDay: '2026-12-10',
        title: '改期',
        allDay: true,
      }).success,
    ).toBe(true)
  })

  it('saveEvent 拒绝空标题、缺 allDay、非法日期与超长说明', () => {
    expect(
      saveEventSchema.safeParse({ eventDay: '2026-12-10', title: '', allDay: true }).success,
    ).toBe(false)
    expect(saveEventSchema.safeParse({ eventDay: '2026-12-10', title: 'x' }).success).toBe(false)
    expect(
      saveEventSchema.safeParse({ eventDay: '2026-02-30', title: 'x', allDay: true }).success,
    ).toBe(false)
    expect(
      saveEventSchema.safeParse({
        eventDay: '2026-12-10',
        title: 'x',
        allDay: true,
        description: 'x'.repeat(MAX_BODY_MD_LENGTH + 1),
      }).success,
    ).toBe(false)
  })

  it('deleteEvent 要求非空 id 与正整数版本', () => {
    expect(deleteEventSchema.safeParse({ id: 'event-1', expectedVersion: 1 }).success).toBe(true)
    expect(deleteEventSchema.safeParse({ id: '', expectedVersion: 1 }).success).toBe(false)
    expect(deleteEventSchema.safeParse({ id: 'event-1', expectedVersion: 0 }).success).toBe(false)
  })
})

describe('board.resizeCard / event.* 入参 schema', () => {
  it('resizeCard 要求合法 cardId、正数 w/h 与正整数版本（>1 由服务层夹紧，schema 放行）', () => {
    expect(
      resizeCardSchema.safeParse({ cardId: 'card-1', w: 0.4, h: 0.3, expectedVersion: 1 }).success,
    ).toBe(true)
    expect(
      resizeCardSchema.safeParse({ cardId: 'card-1', w: 2, h: 2, expectedVersion: 1 }).success,
    ).toBe(true)
    expect(
      resizeCardSchema.safeParse({ cardId: 'card-1', w: 0, h: 0.3, expectedVersion: 1 }).success,
    ).toBe(false)
    expect(
      resizeCardSchema.safeParse({ cardId: 'card-1', w: 0.4, h: -0.1, expectedVersion: 1 }).success,
    ).toBe(false)
    expect(
      resizeCardSchema.safeParse({ cardId: '', w: 0.4, h: 0.3, expectedVersion: 1 }).success,
    ).toBe(false)
    expect(
      resizeCardSchema.safeParse({ cardId: 'card-1', w: 0.4, h: 0.3, expectedVersion: 0 }).success,
    ).toBe(false)
  })

  it('event.linkedNotes / unlinkNote 校验 id；createLinkedNote 只允许 plain|task', () => {
    expect(eventLinkedNotesSchema.safeParse({ eventId: 'ev-1' }).success).toBe(true)
    expect(eventLinkedNotesSchema.safeParse({ eventId: '' }).success).toBe(false)
    expect(eventUnlinkNoteSchema.safeParse({ eventId: 'ev-1', itemId: 'i-1' }).success).toBe(true)
    expect(eventUnlinkNoteSchema.safeParse({ eventId: 'ev-1', itemId: '' }).success).toBe(false)
    expect(
      createLinkedNoteSchema.safeParse({ eventId: 'ev-1', kind: 'plain', bodyMd: '正文' }).success,
    ).toBe(true)
    expect(
      createLinkedNoteSchema.safeParse({ eventId: 'ev-1', kind: 'task', title: '任务' }).success,
    ).toBe(true)
    expect(
      createLinkedNoteSchema.safeParse({ eventId: 'ev-1', kind: 'book', title: 'x' }).success,
    ).toBe(false)
    expect(createLinkedNoteSchema.safeParse({ eventId: 'ev-1' }).success).toBe(false)
    expect(
      createLinkedNoteSchema.safeParse({ eventId: 'ev-1', kind: 'task', title: 'x'.repeat(201) })
        .success,
    ).toBe(false)
  })
})

describe('saveBlockSchema / deleteBlockSchema', () => {
  it('saveBlock 接受新建/改块入参，拒绝空 itemId 与非法版本', () => {
    expect(
      saveBlockSchema.safeParse({
        itemId: 'task-1',
        startLocal: '2026-12-10T09:00',
        endLocal: '2026-12-10T10:00',
      }).success,
    ).toBe(true)
    expect(
      saveBlockSchema.safeParse({
        id: 'block-1',
        itemId: 'task-1',
        expectedVersion: 1,
        startLocal: '2026-12-10T09:00',
        endLocal: '2026-12-11T01:00',
      }).success,
    ).toBe(true)
    expect(
      saveBlockSchema.safeParse({ itemId: '', startLocal: 'x', endLocal: 'y' }).success,
    ).toBe(false)
    expect(
      saveBlockSchema.safeParse({
        itemId: 'task-1',
        expectedVersion: 0,
        startLocal: 'x',
        endLocal: 'y',
      }).success,
    ).toBe(false)
    expect(
      saveBlockSchema.safeParse({
        itemId: 'task-1',
        expectedVersion: 1.5,
        startLocal: 'x',
        endLocal: 'y',
      }).success,
    ).toBe(false)
  })

  it('deleteBlock 要求非空 id 与正整数版本', () => {
    expect(deleteBlockSchema.safeParse({ id: 'block-1', expectedVersion: 1 }).success).toBe(true)
    expect(deleteBlockSchema.safeParse({ id: '', expectedVersion: 1 }).success).toBe(false)
    expect(deleteBlockSchema.safeParse({ id: 'block-1', expectedVersion: 0 }).success).toBe(false)
  })
})

describe('createEventSeriesSchema（series.createEvent）', () => {
  const dailyRule = {
    startDay: '2026-12-10',
    untilDay: null,
    frequency: 'daily' as const,
    intervalN: 1,
    weekdays: [],
  }

  it('接受全天与定时两态（时刻为字符串，语义校验在服务层）', () => {
    expect(
      createEventSeriesSchema.safeParse({ title: '全天', allDay: true, rule: dailyRule }).success,
    ).toBe(true)
    expect(
      createEventSeriesSchema.safeParse({
        title: '定时',
        allDay: false,
        startLocalTime: '09:00',
        endLocalTime: '10:00',
        rule: dailyRule,
      }).success,
    ).toBe(true)
  })

  it('拒绝空标题、缺 allDay、非法规则与超长说明', () => {
    expect(createEventSeriesSchema.safeParse({ allDay: true, rule: dailyRule }).success).toBe(false)
    expect(
      createEventSeriesSchema.safeParse({ title: '', allDay: true, rule: dailyRule }).success,
    ).toBe(false)
    expect(createEventSeriesSchema.safeParse({ title: 'x', rule: dailyRule }).success).toBe(false)
    expect(
      createEventSeriesSchema.safeParse({
        title: 'x',
        allDay: true,
        description: 'x'.repeat(MAX_BODY_MD_LENGTH + 1),
        rule: dailyRule,
      }).success,
    ).toBe(false)
    expect(
      createEventSeriesSchema.safeParse({
        title: 'x',
        allDay: true,
        rule: { ...dailyRule, startDay: '2026-02-30' },
      }).success,
    ).toBe(false)
  })
})

describe('document.* 与文档卡入参 schema', () => {
  it('saveDocumentSchema：新建与保存两态；标题可为空串、正文必填；拒绝超长与非法 homeDay', () => {
    expect(
      saveDocumentSchema.safeParse({ homeDay: '2026-12-10', title: '', bodyMd: '' }).success,
    ).toBe(true)
    expect(
      saveDocumentSchema.safeParse({
        id: 'doc-1',
        expectedVersion: 1,
        homeDay: '2026-12-10',
        title: '标题',
        bodyMd: '# 正文',
      }).success,
    ).toBe(true)
    expect(saveDocumentSchema.safeParse({ title: 'x', bodyMd: '' }).success).toBe(false)
    expect(
      saveDocumentSchema.safeParse({ homeDay: '2026-02-30', title: 'x', bodyMd: '' }).success,
    ).toBe(false)
    expect(
      saveDocumentSchema.safeParse({
        homeDay: '2026-12-10',
        title: '标'.repeat(201),
        bodyMd: '',
      }).success,
    ).toBe(false)
    expect(
      saveDocumentSchema.safeParse({
        homeDay: '2026-12-10',
        title: 'x',
        bodyMd: 'x'.repeat(MAX_BODY_MD_LENGTH + 1),
      }).success,
    ).toBe(false)
  })

  it('archiveDocumentSchema 要求非空 id 与正整数版本', () => {
    expect(archiveDocumentSchema.safeParse({ id: 'doc-1', expectedVersion: 1 }).success).toBe(true)
    expect(archiveDocumentSchema.safeParse({ id: '', expectedVersion: 1 }).success).toBe(false)
    expect(archiveDocumentSchema.safeParse({ id: 'doc-1', expectedVersion: 0 }).success).toBe(false)
  })

  it('placeDocumentSchema / removeDocumentSchema 要求合法日期与非空 docId', () => {
    expect(
      placeDocumentSchema.safeParse({
        day: '2026-12-10',
        docId: 'doc-1',
        x: 0.1,
        y: 0.1,
        w: 0.2,
        h: 0.2,
      }).success,
    ).toBe(true)
    expect(
      placeDocumentSchema.safeParse({
        day: '2026-12-10',
        docId: '',
        x: 0.1,
        y: 0.1,
        w: 0.2,
        h: 0.2,
      }).success,
    ).toBe(false)
    expect(removeDocumentSchema.safeParse({ day: '2026-12-10', docId: 'doc-1' }).success).toBe(true)
    expect(removeDocumentSchema.safeParse({ day: '2026-2-3', docId: 'doc-1' }).success).toBe(false)
  })
})

describe('resource.* 入参 schema', () => {
  it('addUrl 要求名称与网址非空并限长（HTTP 校验在服务层）', () => {
    expect(
      resourceAddUrlSchema.safeParse({ name: '站点', url: 'https://example.com' }).success,
    ).toBe(true)
    expect(resourceAddUrlSchema.safeParse({ name: '站点', url: '' }).success).toBe(false)
    expect(resourceAddUrlSchema.safeParse({ name: '', url: 'https://a.com' }).success).toBe(true) // trim 后由服务层拒绝
    expect(
      resourceAddUrlSchema.safeParse({ name: 'x', url: 'x'.repeat(2001) }).success,
    ).toBe(false)
    expect(
      resourceAddUrlSchema.safeParse({ name: '名'.repeat(201), url: 'https://a.com' }).success,
    ).toBe(false)
  })

  it('list 只接受声明的 filter 枚举与字符串 query', () => {
    expect(resourceListSchema.safeParse({}).success).toBe(true)
    expect(resourceListSchema.safeParse({ filter: 'unlinked', query: '报告' }).success).toBe(true)
    expect(resourceListSchema.safeParse({ filter: 'video' }).success).toBe(false)
    expect(resourceListSchema.safeParse({ query: 'x'.repeat(201) }).success).toBe(false)
  })

  it('link/unlink 要求非空 resourceId 与 itemId', () => {
    expect(linkResourceSchema.safeParse({ resourceId: 'r-1', itemId: 'i-1' }).success).toBe(true)
    expect(linkResourceSchema.safeParse({ resourceId: '', itemId: 'i-1' }).success).toBe(false)
    expect(linkResourceSchema.safeParse({ resourceId: 'r-1', itemId: '' }).success).toBe(false)
  })

  it('search 拒绝空查询与非法 filter；listLinks/delete 校验 id', () => {
    expect(resourceSearchSchema.safeParse({ query: '复习' }).success).toBe(true)
    expect(resourceSearchSchema.safeParse({ query: '', filter: 'all' }).success).toBe(false)
    expect(resourceSearchSchema.safeParse({ query: '复习', filter: 'video' }).success).toBe(false)
    expect(resourceListLinksSchema.safeParse({ resourceId: 'r-1' }).success).toBe(true)
    expect(resourceListLinksSchema.safeParse({ resourceId: '' }).success).toBe(false)
    expect(resourceListForItemSchema.safeParse({ itemId: 'i-1' }).success).toBe(true)
    expect(resourceListForItemSchema.safeParse({ itemId: '' }).success).toBe(false)
    expect(resourceOpenSchema.safeParse({ resourceId: 'r-1' }).success).toBe(true)
    expect(resourceOpenSchema.safeParse({ resourceId: '' }).success).toBe(false)
    expect(resourceOpenSchema.safeParse({}).success).toBe(false)
    expect(resourceDeleteSchema.safeParse({ resourceId: 'r-1' }).success).toBe(true)
    expect(resourceDeleteSchema.safeParse({ resourceId: 'r-1', expectedVersion: 0 }).success).toBe(
      false,
    )
  })
})

describe('item.updateDeadline 入参 schema', () => {
  it('dueDay 允许 null（清除）与合法日期；拒绝非法日期/版本', () => {
    expect(
      updateDeadlineSchema.safeParse({ itemId: 'i-1', dueDay: '2026-12-10', expectedVersion: 1 }).success,
    ).toBe(true)
    expect(
      updateDeadlineSchema.safeParse({ itemId: 'i-1', dueDay: null, expectedVersion: 2 }).success,
    ).toBe(true)
    expect(
      updateDeadlineSchema.safeParse({ itemId: 'i-1', dueDay: '2026-02-30', expectedVersion: 1 }).success,
    ).toBe(false)
    expect(
      updateDeadlineSchema.safeParse({ itemId: 'i-1', dueDay: 'not-a-day', expectedVersion: 1 }).success,
    ).toBe(false)
    expect(updateDeadlineSchema.safeParse({ itemId: 'i-1', dueDay: null }).success).toBe(false)
    expect(
      updateDeadlineSchema.safeParse({ itemId: 'i-1', dueDay: null, expectedVersion: 0 }).success,
    ).toBe(false)
    expect(updateDeadlineSchema.safeParse({ itemId: '', dueDay: null, expectedVersion: 1 }).success).toBe(
      false,
    )
  })
})

describe('zone.* / preset.* / settings.* 入参 schema（D1）', () => {
  const zone = { name: '工作', color: '#3366FF', x: 0.1, y: 0.1, w: 0.4, h: 0.5 }

  it('zoneInput：名称/颜色/相对坐标；w/h 必须为正数', () => {
    expect(zoneInputSchema.safeParse(zone).success).toBe(true)
    expect(zoneInputSchema.safeParse({ ...zone, name: '' }).success).toBe(false)
    expect(zoneInputSchema.safeParse({ ...zone, name: 'x'.repeat(51) }).success).toBe(false)
    expect(zoneInputSchema.safeParse({ ...zone, color: '' }).success).toBe(false)
    expect(zoneInputSchema.safeParse({ ...zone, w: 0 }).success).toBe(false)
    expect(zoneInputSchema.safeParse({ ...zone, h: -1 }).success).toBe(false)
    expect(zoneInputSchema.safeParse({ ...zone, x: Number.NaN }).success).toBe(false)
  })

  it('zone.list 需要合法 day；zone.replaceDay 接受空数组/多分区、拒绝非法日期', () => {
    expect(zoneListSchema.safeParse({ day: '2026-12-10' }).success).toBe(true)
    expect(zoneListSchema.safeParse({ day: '2026-02-30' }).success).toBe(false)
    expect(zoneReplaceDaySchema.safeParse({ day: '2026-12-10', zones: [] }).success).toBe(true)
    expect(
      zoneReplaceDaySchema.safeParse({ day: '2026-12-10', zones: [zone, { ...zone, name: '休息' }] })
        .success,
    ).toBe(true)
    expect(zoneReplaceDaySchema.safeParse({ day: '2026-12-10', zones: [{ ...zone, w: 0 }] }).success).toBe(
      false,
    )
  })

  it('preset.save 名称 1–50；preset.remove/applyToDay 与 settings 的 null 语义', () => {
    expect(presetSaveSchema.safeParse({ name: '学习', zones: [zone] }).success).toBe(true)
    expect(presetSaveSchema.safeParse({ name: '', zones: [] }).success).toBe(false)
    expect(presetSaveSchema.safeParse({ name: 'x'.repeat(51), zones: [] }).success).toBe(false)
    expect(presetRemoveSchema.safeParse({ id: 'p-1' }).success).toBe(true)
    expect(presetRemoveSchema.safeParse({ id: '' }).success).toBe(false)
    expect(presetApplyToDaySchema.safeParse({ presetId: null, day: '2026-12-10' }).success).toBe(true)
    expect(presetApplyToDaySchema.safeParse({ presetId: 'p-1', day: '2026-12-10' }).success).toBe(true)
    expect(presetApplyToDaySchema.safeParse({ presetId: 'p-1', day: 'bad' }).success).toBe(false)
    expect(settingsSetDefaultPresetSchema.safeParse({ presetId: null }).success).toBe(true)
    expect(settingsSetDefaultPresetSchema.safeParse({ presetId: 'p-1' }).success).toBe(true)
    expect(settingsSetDefaultPresetSchema.safeParse({}).success).toBe(false)
  })
})

describe('decor.* 入参 schema（D2）', () => {
  const item = { decorId: 'd-1', assetId: 'a-1', x: 0.1, y: 0.1, w: 0.2, h: 0.2 }

  it('decor.list 需要合法 day；saveToday 接受空数组与多条，拒绝非法条目', () => {
    expect(decorListSchema.safeParse({ day: '2026-12-10' }).success).toBe(true)
    expect(decorListSchema.safeParse({ day: 'bad' }).success).toBe(false)
    expect(decorSaveTodaySchema.safeParse({ entries: [] }).success).toBe(true)
    expect(decorSaveTodaySchema.safeParse({ entries: [item, { ...item, decorId: 'd-2' }] }).success).toBe(
      true,
    )
    expect(decorSaveTodaySchema.safeParse({ entries: [{ ...item, decorId: '' }] }).success).toBe(false)
    expect(decorSaveTodaySchema.safeParse({ entries: [{ ...item, assetId: '' }] }).success).toBe(false)
    expect(decorSaveTodaySchema.safeParse({ entries: [{ ...item, w: 0 }] }).success).toBe(false)
    expect(decorSaveTodaySchema.safeParse({ entries: [{ ...item, h: -0.1 }] }).success).toBe(false)
    expect(decorSaveTodaySchema.safeParse({}).success).toBe(false)
  })
})

describe('timer.* 入参 schema', () => {
  it('setDurations 校验 1–180 / 1–60 的整数分钟', () => {
    expect(timerDurationsSchema.safeParse({ focusMin: 25, restMin: 5 }).success).toBe(true)
    expect(timerDurationsSchema.safeParse({ focusMin: 1, restMin: 1 }).success).toBe(true)
    expect(timerDurationsSchema.safeParse({ focusMin: 180, restMin: 60 }).success).toBe(true)
    expect(timerDurationsSchema.safeParse({ focusMin: 0, restMin: 5 }).success).toBe(false)
    expect(timerDurationsSchema.safeParse({ focusMin: 181, restMin: 5 }).success).toBe(false)
    expect(timerDurationsSchema.safeParse({ focusMin: 25.5, restMin: 5 }).success).toBe(false)
    expect(timerDurationsSchema.safeParse({ focusMin: 25, restMin: 61 }).success).toBe(false)
    expect(timerDurationsSchema.safeParse({ focusMin: 25 }).success).toBe(false)
  })

  it('setToggles 两个开关均可选、必须是布尔', () => {
    expect(timerTogglesSchema.safeParse({}).success).toBe(true)
    expect(timerTogglesSchema.safeParse({ soundEnabled: false }).success).toBe(true)
    expect(
      timerTogglesSchema.safeParse({ soundEnabled: true, animationEnabled: false }).success,
    ).toBe(true)
    expect(timerTogglesSchema.safeParse({ soundEnabled: 'yes' }).success).toBe(false)
  })
})

describe('ai.* 入参 schema', () => {
  it('send 非空且不超过 4000 字；confirm 的 stepIds 可选', () => {
    expect(aiSendSchema.safeParse({ text: '你好' }).success).toBe(true)
    expect(aiSendSchema.safeParse({ text: '' }).success).toBe(false)
    expect(aiSendSchema.safeParse({ text: 'x'.repeat(4001) }).success).toBe(false)
    expect(aiConfirmSchema.safeParse({ planId: 'p-1' }).success).toBe(true)
    expect(aiConfirmSchema.safeParse({ planId: 'p-1', stepIds: ['s-1', 's-2'] }).success).toBe(true)
    expect(aiConfirmSchema.safeParse({ planId: '' }).success).toBe(false)
  })

  it('setApiKey 非空且不过长；step/memory 入参校验 id', () => {
    expect(aiSetApiKeySchema.safeParse({ key: 'sk-x' }).success).toBe(true)
    expect(aiSetApiKeySchema.safeParse({ key: '   ' }).success).toBe(false)
    expect(aiSetApiKeySchema.safeParse({ key: 'x'.repeat(501) }).success).toBe(false)
    expect(aiStepSchema.safeParse({ stepId: 's-1' }).success).toBe(true)
    expect(aiStepSchema.safeParse({ stepId: '' }).success).toBe(false)
    expect(memoryAddSchema.safeParse({ text: '习惯', topic: '' }).success).toBe(true)
    expect(memoryAddSchema.safeParse({ text: '习惯' }).success).toBe(false)
    expect(memoryAddSchema.safeParse({ text: '', topic: '' }).success).toBe(false)
    expect(memoryUpdateSchema.safeParse({ id: 'm-1', text: '内容' }).success).toBe(true)
    expect(memoryUpdateSchema.safeParse({ id: 'm-1', text: '' }).success).toBe(false)
  })
})
