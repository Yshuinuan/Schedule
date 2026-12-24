import { courseInfoSchema } from '../../../shared/courses'
import { z } from 'zod'

import { daySchema } from '../../../shared/validation'
import { MAX_BOOK_CHILDREN } from '../../services/bookService'
import {
  MAX_BODY_MD_LENGTH,
  MAX_ESTIMATE_MIN,
  MAX_TITLE_LENGTH,
  MIN_ESTIMATE_MIN,
  MIN_TITLE_LENGTH,
} from '../../services/itemService'
import {
  MAX_CHANGE_REASON_LENGTH,
  MAX_WORK_LOG_MINUTES,
  MAX_WORK_LOG_TEXT_LENGTH,
} from '../../services/transitionService'

/**
 * IPC 入参 schema（Zod）。
 *
 * 只做「类型/格式/范围」校验；业务规则（存在性、整本不可上板、坐标夹紧、
 * 版本冲突、trim 后标题）在 services 层处理并返回契约错误码。校验失败由 router
 * 统一转成 `INVALID_INPUT`，不泄漏 Zod 内部结构。
 */

// 正文上限从服务层常量引入（普通便签与独立任务共用同一上限），保留本模块导出供测试。
export { MAX_BODY_MD_LENGTH }

const idSchema = z.string().min(1, 'ID 不能为空').max(100, 'ID 过长')

const finiteNumber = z.number().refine((value) => Number.isFinite(value), {
  message: '必须是有限数字',
})

/** `item.createPlainNote` 入参。 */
export const createPlainNoteSchema = z.object({
  bodyMd: z.string().max(MAX_BODY_MD_LENGTH, `正文不能超过 ${MAX_BODY_MD_LENGTH} 字符`),
})

/**
 * `item.createTask` 入参（校验层先挡明显非法值；服务层再校验一次并 trim）。
 * - title：trim 后 1–200 字符（schema 只判断 trim 后长度，不改写原值）；
 * - bodyMd：可选，上限同普通便签；
 * - dueDay：可选 null 或 `daySchema` 合法本地日期；
 * - priority：可选整数 0–3（0=未设置、1=低、2=中、3=高，D-010）；
 * - estimateMin：可选 null 或整数 1–10000。
 */
export const createTaskSchema = z.object({
  title: z
    .string()
    .refine((value) => value.trim().length >= MIN_TITLE_LENGTH, {
      message: '任务标题不能为空',
    })
    .refine((value) => value.trim().length <= MAX_TITLE_LENGTH, {
      message: `任务标题不能超过 ${MAX_TITLE_LENGTH} 个字符`,
    }),
  bodyMd: z
    .string()
    .max(MAX_BODY_MD_LENGTH, `正文不能超过 ${MAX_BODY_MD_LENGTH} 字符`)
    .optional(),
  dueDay: daySchema.nullable().optional(),
  dueTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  priority: z
    .number()
    .int()
    .min(0, '优先级只能是 0（未设置）、1（低）、2（中）、3（高）')
    .max(3, '优先级只能是 0（未设置）、1（低）、2（中）、3（高）')
    .optional(),
  estimateMin: z
    .number()
    .int()
    .min(MIN_ESTIMATE_MIN, `预计工作量必须在 ${MIN_ESTIMATE_MIN}–${MAX_ESTIMATE_MIN} 分钟之间`)
    .max(MAX_ESTIMATE_MIN, `预计工作量必须在 ${MIN_ESTIMATE_MIN}–${MAX_ESTIMATE_MIN} 分钟之间`)
    .nullable()
    .optional(),
})

/** `board.place` 入参：允许超界坐标，服务层夹紧后返回最终值。 */
export const placeCardSchema = z.object({
  day: daySchema,
  itemId: idSchema,
  x: finiteNumber,
  y: finiteNumber,
  w: finiteNumber,
  h: finiteNumber,
})

/** `board.move` 入参：只改位置，尺寸沿用原卡。 */
export const moveCardSchema = z.object({
  cardId: idSchema,
  x: finiteNumber,
  y: finiteNumber,
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

/** `board.remove` 入参。 */
export const removeCardSchema = z.object({
  day: daySchema,
  itemId: idSchema,
})

/** `board.placeDocument` 入参：坐标允许超界，服务层夹紧（规则同 `board.place`）。 */
export const placeDocumentSchema = z.object({
  day: daySchema,
  docId: idSchema,
  x: finiteNumber,
  y: finiteNumber,
  w: finiteNumber,
  h: finiteNumber,
})

/** `board.removeDocument` 入参（只移除该日那张卡；无卡幂等成功）。 */
export const removeDocumentSchema = z.object({
  day: daySchema,
  docId: idSchema,
})

/** 事项 id 入参（`item.detail` 直接传字符串）。 */
export const itemIdSchema = idSchema

export const updateContentSchema = z.object({
  itemId: idSchema,
  expectedVersion: z.number().int().positive(),
  title: z.string().trim().max(MAX_TITLE_LENGTH),
  bodyMd: z.string().max(MAX_BODY_MD_LENGTH),
})

const taskStatusSchema = z.enum(['pending', 'in_progress', 'done', 'cancelled'])

function workLogTextSchema(label: string) {
  return z
    .string()
    .refine((value) => value.trim().length <= MAX_WORK_LOG_TEXT_LENGTH, {
      message: `${label}不能超过 ${MAX_WORK_LOG_TEXT_LENGTH} 个字符`,
    })
}

/**
 * `item.transition` 入参。
 * - target：四态之一（pending = 撤销完成/取消）；
 * - effectiveDay：发生日，可补记历史；是否 ≤ 今天由服务层按注入时钟判断；
 * - expectedVersion：乐观并发版本。
 */
/** `item.updateDeadline` 入参：dueDay=null 清除期限；只改 due_day + version+1。 */
export const updateDeadlineSchema = z.object({
  priority: z.number().int().min(0).max(3).optional(),
  itemId: idSchema,
  dueDay: daySchema.nullable(),
  dueTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

export const transitionSchema = z.object({
  itemId: idSchema,
  target: taskStatusSchema,
  effectiveDay: daySchema,
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
  reason: z
    .string()
    .refine((value) => value.trim().length <= MAX_CHANGE_REASON_LENGTH, {
      message: `原因不能超过 ${MAX_CHANGE_REASON_LENGTH} 个字符`,
    })
    .optional(),
})

/**
 * `item.record` 入参。
 * - workDay：发生日，是否 ≤ 今天由服务层判断；
 * - minutes：null = 未填、0 = 明确填了零分钟，0–1440 整数；
 * - 文本字段 trim 后保存，服务层再校验「至少一项内容」。
 */
export const recordSchema = z.object({
  itemId: idSchema,
  workDay: daySchema,
  minutes: z
    .number()
    .int()
    .min(0, `实际投入分钟必须在 0–${MAX_WORK_LOG_MINUTES} 之间`)
    .max(MAX_WORK_LOG_MINUTES, `实际投入分钟必须在 0–${MAX_WORK_LOG_MINUTES} 之间`)
    .nullable()
    .optional(),
  activity: workLogTextSchema('实际内容').optional(),
  outcome: workLogTextSchema('成果').optional(),
  difficulty: workLogTextSchema('困难').optional(),
  nextStep: workLogTextSchema('下一步').optional(),
})

/** 标题 schema：trim 后 1–200（不改写原值，trim 在服务层完成）。 */
function titleSchema(label: string) {
  return z
    .string()
    .refine((value) => value.trim().length >= MIN_TITLE_LENGTH, {
      message: `${label}不能为空`,
    })
    .refine((value) => value.trim().length <= MAX_TITLE_LENGTH, {
      message: `${label}不能超过 ${MAX_TITLE_LENGTH} 个字符`,
    })
}

/**
 * `book.create` 入参。
 * - title：trim 后 1–200；
 * - children：快速列表，上限 50 项，逐项 trim 1–200；
 * - dueDay/priority 规则与独立任务一致。
 */
export const createBookSchema = z.object({
  title: titleSchema('便签本名称'),
  bodyMd: z
    .string()
    .max(MAX_BODY_MD_LENGTH, `便签本说明不能超过 ${MAX_BODY_MD_LENGTH} 字符`)
    .optional(),
  dueDay: daySchema.nullable().optional(),
  priority: z
    .number()
    .int()
    .min(0, '优先级只能是 0（未设置）、1（低）、2（中）、3（高）')
    .max(3, '优先级只能是 0（未设置）、1（低）、2（中）、3（高）')
    .optional(),
  children: z
    .array(titleSchema('子任务名称'))
    .max(MAX_BOOK_CHILDREN, `快速列表最多 ${MAX_BOOK_CHILDREN} 项`)
    .optional(),
})

/** `book.addChild` 入参。 */
export const addChildSchema = z.object({
  bookId: idSchema,
  title: titleSchema('子任务名称'),
})

/** `book.detail` 入参（bookId 直接传字符串）。 */
export const bookIdSchema = idSchema

/** `book.confirmDone` 入参：confirmedRemaining 必须与服务端重算值一致。 */
export const confirmBookDoneSchema = z.object({
  bookId: idSchema,
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
  confirmedRemaining: z.number().int().min(0, '确认的仍需执行数必须是非负整数'),
})

/**
 * 重复规则 schema（结构校验；语义校验在 seriesService：daily 的 weekdays 必须空、
 * weekly 必须非空去重升序等）。
 * `weekdays` 取值与 `Date#getDay()` 一致：**0 = 周日**、1 = 周一 … 6 = 周六。
 */
const repeatRuleSchema = z.object({
  startDay: daySchema,
  untilDay: daySchema.nullable(),
  frequency: z.enum(['daily', 'weekly']),
  intervalN: z.number().int().min(1, '重复间隔必须是大于等于 1 的整数'),
  weekdays: z.array(z.number().int().min(0).max(6)),
})

/** `series.create` 入参（标题/正文/优先级/预计规则沿用独立任务口径）。 */
export const createRepeatSchema = z.object({
  title: titleSchema('重复任务标题'),
  bodyMd: z
    .string()
    .max(MAX_BODY_MD_LENGTH, `重复任务正文不能超过 ${MAX_BODY_MD_LENGTH} 字符`)
    .optional(),
  priority: z
    .number()
    .int()
    .min(0, '优先级只能是 0（未设置）、1（低）、2（中）、3（高）')
    .max(3, '优先级只能是 0（未设置）、1（低）、2（中）、3（高）')
    .optional(),
  estimateMin: z
    .number()
    .int()
    .min(MIN_ESTIMATE_MIN, `预计工作量必须在 ${MIN_ESTIMATE_MIN}–${MAX_ESTIMATE_MIN} 分钟之间`)
    .max(MAX_ESTIMATE_MIN, `预计工作量必须在 ${MIN_ESTIMATE_MIN}–${MAX_ESTIMATE_MIN} 分钟之间`)
    .nullable()
    .optional(),
  rule: repeatRuleSchema,
})

export const updateTaskRuleSchema = z.object({
  seriesId: idSchema,
  expectedVersion: z.number().int().positive(),
  rule: repeatRuleSchema,
})

/** `series.skip` 入参。 */
export const seriesSkipSchema = z.object({
  seriesId: idSchema,
  originDay: daySchema,
})

/**
 * `series.createEvent` 入参（重复日程）：标题/说明/全天/时刻 + 复用重复规则。
 * 时刻为仅时分 `HH:mm`，非全天必填且 `endLocalTime > startLocalTime`（同日，跨午夜不支持）。
 */
export const createEventSeriesSchema = z.object({
  title: titleSchema('重复日程标题'),
  description: z
    .string()
    .max(MAX_BODY_MD_LENGTH, `重复日程说明不能超过 ${MAX_BODY_MD_LENGTH} 字符`)
    .optional(),
  allDay: z.boolean(),
  startLocalTime: z.string().nullable().optional(),
  endLocalTime: z.string().nullable().optional(),
  rule: repeatRuleSchema,
})

/**
 * `item.restore` / `item.delete` 共用入参：明确事项 id + 预期版本。
 * 两者都只允许已归档事项（服务层校验，活动项 → INVALID_INPUT）。
 */
export const archiveItemCommandSchema = z.object({
  itemId: idSchema,
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

/** `calendar.range` 入参：两端都含的本地日期区间。 */
export const calendarRangeSchema = z.object({
  startDay: daySchema,
  endDay: daySchema,
})

/**
 * `calendar.saveEvent` 入参：新建（无 id）/ 改期（有 id 且必带 expectedVersion）。
 * 时间边界（allDay 两态、半开区间、eventDay 与开始日期一致）在服务层做语义校验。
 */
export const saveEventSchema = z.object({
  course: courseInfoSchema.optional(),
  isPoint: z.boolean().optional(),
  id: z.string().min(1, '日程 ID 不能为空').max(100, '日程 ID 过长').optional(),
  eventDay: daySchema,
  title: titleSchema('日程标题'),
  description: z
    .string()
    .max(MAX_BODY_MD_LENGTH, `日程说明不能超过 ${MAX_BODY_MD_LENGTH} 字符`)
    .optional(),
  allDay: z.boolean(),
  startLocal: z.string().nullable().optional(),
  endLocal: z.string().nullable().optional(),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数').optional(),
})

/** `calendar.deleteEvent` 入参。 */
export const deleteEventSchema = z.object({
  id: z.string().min(1, '日程 ID 不能为空').max(100, '日程 ID 过长'),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

/**
 * `block.save` 入参：新建（无 id）/ 改块（有 id 且必带 expectedVersion）。
 * 时间边界（本地格式、end > start、只允许 task/child/repeat）在服务层校验。
 */
export const saveBlockSchema = z.object({
  id: z.string().min(1, '时间块 ID 不能为空').max(100, '时间块 ID 过长').optional(),
  itemId: idSchema,
  startLocal: z.string().min(1, '开始时间不能为空'),
  endLocal: z.string().min(1, '结束时间不能为空'),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数').optional(),
})

/** `block.delete` 入参。 */
export const deleteBlockSchema = z.object({
  id: z.string().min(1, '时间块 ID 不能为空').max(100, '时间块 ID 过长'),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

/**
 * `document.create` / `document.save` 入参（共用 SaveDocumentInput）：
 * - 新建（无 id）：`homeDay` 必填；
 * - 保存（有 id）：必须带 `expectedVersion`；`title` trim 后可空，`bodyMd` 是 Markdown 源文。
 */
export const saveDocumentSchema = z.object({
  id: z.string().min(1, '文档 ID 不能为空').max(100, '文档 ID 过长').optional(),
  homeDay: daySchema,
  title: z
    .string()
    .max(MAX_TITLE_LENGTH, `文档标题不能超过 ${MAX_TITLE_LENGTH} 个字符`),
  bodyMd: z
    .string()
    .max(MAX_BODY_MD_LENGTH, `文档正文不能超过 ${MAX_BODY_MD_LENGTH} 字符`),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数').optional(),
})

/** `document.archive` 入参。 */
export const archiveDocumentSchema = z.object({
  id: z.string().min(1, '文档 ID 不能为空').max(100, '文档 ID 过长'),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

/** `resource.addUrl` 入参（http/https 校验与规范化在服务层）。 */
export const resourceAddUrlSchema = z.object({
  name: z.string().max(MAX_TITLE_LENGTH, `资源名称不能超过 ${MAX_TITLE_LENGTH} 个字符`),
  url: z.string().min(1, '网址不能为空').max(2000, '网址不能超过 2000 个字符'),
})

/** `resource.list` 入参：filter 省略 = all；query 按名称子串匹配（服务层 NFKC+大小写折叠）。 */
export const resourceListSchema = z.object({
  filter: z.enum(['all', 'file', 'url', 'markdown', 'unlinked']).optional(),
  query: z.string().max(200, '搜索词不能超过 200 个字符').optional(),
})

/** `resource.link` / `resource.unlink` 共用入参。 */
export const linkResourceSchema = z.object({
  resourceId: idSchema,
  itemId: idSchema,
})

/** `resource.search` 入参：空查询由 schema 与服务层双重拦截。 */
export const resourceSearchSchema = z.object({
  query: z.string().min(1, '搜索内容不能为空').max(200, '搜索词不能超过 200 个字符'),
  filter: z.enum(['all', 'file', 'url', 'markdown', 'unlinked']).optional(),
})

/** `resource.listLinks` 入参。 */
export const resourceListLinksSchema = z.object({
  resourceId: idSchema,
})

/** `resource.listForItem` 入参：按事项反查其关联资源。 */
export const resourceListForItemSchema = z.object({
  itemId: idSchema,
})

/** `resource.open` 入参：交给系统程序/浏览器打开。 */
export const resourceOpenSchema = z.object({
  resourceId: idSchema,
})

/** `board.resizeCard` 入参：只改尺寸；w/h 超界由服务层夹紧到板内。 */
export const resizeCardSchema = z.object({
  cardId: idSchema,
  w: z.number().positive('卡片宽度必须大于 0'),
  h: z.number().positive('卡片高度必须大于 0'),
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

/** `event.linkedNotes` 入参。 */
export const eventLinkedNotesSchema = z.object({
  eventId: idSchema,
})

/** `event.createLinkedNote` 入参（kind 仅 plain/task；task 的 title 由服务层 trim 校验 1–200）。 */
export const createLinkedNoteSchema = z.object({
  eventId: idSchema,
  kind: z.enum(['plain', 'task']),
  title: z.string().max(200, '便签标题不能超过 200 个字符').optional(),
  bodyMd: z.string().max(200_000, '便签正文过长').optional(),
})

/** `event.unlinkNote` 入参。 */
export const eventUnlinkNoteSchema = z.object({
  eventId: idSchema,
  itemId: idSchema,
})

/** 分区入参（D1）：名称/颜色/相对坐标；服务层再做 trim 与夹紧。 */
export const zoneInputSchema = z.object({
  name: z.string().min(1, '分区名称不能为空').max(50, '分区名称不能超过 50 个字符'),
  color: z.string().min(1, '分区颜色不能为空').max(32, '分区颜色过长'),
  x: z.number(),
  y: z.number(),
  w: z.number().positive('分区宽度必须大于 0'),
  h: z.number().positive('分区高度必须大于 0'),
})

/** `zone.list` 入参。 */
export const zoneListSchema = z.object({ day: daySchema })

/** `zone.replaceDay` 入参：整天整体替换（空数组=清空）。 */
export const zoneReplaceDaySchema = z.object({
  day: daySchema,
  zones: z.array(zoneInputSchema).max(100, '一天最多 100 个分区'),
})

/** `preset.save` 入参：同名覆盖；只存分区属性。 */
export const presetSaveSchema = z.object({
  name: z.string().min(1, '预设名称不能为空').max(50, '预设名称不能超过 50 个字符'),
  zones: z.array(zoneInputSchema).max(100, '预设最多 100 个分区'),
})

/** `preset.remove` 入参。 */
export const presetRemoveSchema = z.object({ id: idSchema })

/** `preset.applyToDay` 入参：presetId=null 清空该日分区。 */
export const presetApplyToDaySchema = z.object({
  presetId: idSchema.nullable(),
  day: daySchema,
})

/** `settings.setDefaultPreset` 入参：null 清除默认。 */
export const settingsSetDefaultPresetSchema = z.object({
  presetId: idSchema.nullable(),
})

/** `decor.list` 入参。 */
export const decorListSchema = z.object({ day: daySchema })

/** `decor.saveToday` 的条目（无 url，服务端按 asset 生成；坐标由服务层夹紧）。 */
export const decorEntryInputSchema = z.object({
  decorId: z.string().min(1, '装饰 id 不能为空').max(200, '装饰 id 过长'),
  assetId: idSchema,
  x: z.number(),
  y: z.number(),
  w: z.number().positive('装饰宽度必须大于 0'),
  h: z.number().positive('装饰高度必须大于 0'),
})

/** `decor.saveToday` 入参：今天整版清单（空数组 = 今天起无装饰，必须落一版空清单）。 */
export const decorSaveTodaySchema = z.object({
  entries: z.array(decorEntryInputSchema).max(200, '一版最多 200 个装饰'),
})

/** `resource.delete` 入参（expectedVersion 为契约预留字段，0008 的 resource 无版本列）。 */
export const resourceDeleteSchema = z.object({
  resourceId: idSchema,
  expectedVersion: z.number().int().min(1, '版本号必须为正整数').optional(),
})

/** `timer.setDurations` 入参（服务层再校验一次范围）。 */
export const timerDurationsSchema = z.object({
  focusMin: z
    .number()
    .int('专注时长必须是整数分钟')
    .min(1, '专注时长不能小于 1 分钟')
    .max(180, '专注时长不能超过 180 分钟'),
  restMin: z
    .number()
    .int('休息时长必须是整数分钟')
    .min(1, '休息时长不能小于 1 分钟')
    .max(60, '休息时长不能超过 60 分钟'),
})

/** `timer.setToggles` 入参：两个开关都可选，只改传入的项。 */
export const timerTogglesSchema = z.object({
  soundEnabled: z.boolean().optional(),
  animationEnabled: z.boolean().optional(),
})

/** `ai.send` 入参（Key 不在其中；消息长度限制与服务层一致）。 */
export const aiSendSchema = z.object({
  text: z.string().min(1, '消息内容不能为空').max(4000, '消息不能超过 4000 个字符'),
})

/** `ai.confirm` 入参：省略 stepIds = 全部 pending。 */
export const aiConfirmSchema = z.object({
  planId: idSchema,
  stepIds: z.array(idSchema).max(100).optional(),
})

/** `ai.cancelStep` / `ai.retryStep` 入参。 */
export const aiStepSchema = z.object({
  stepId: idSchema,
})

/** `ai.retryMessage` 入参。 */
export const aiRetryMessageSchema = z.object({
  messageId: idSchema,
})

/** `ai.setApiKey` 入参（明文仅出现在本命令；主进程 safeStorage 加密后落盘）。 */
export const aiSetApiKeySchema = z.object({
  key: z.string().trim().min(1, 'API Key 不能为空').max(500, 'API Key 过长'),
})

/** `ai.memoryAdd` 入参。 */
export const memoryAddSchema = z.object({
  text: z.string().min(1, '记忆内容不能为空').max(2000, '记忆内容不能超过 2000 个字符'),
  topic: z.string().max(200, '记忆主题不能超过 200 个字符'),
})

/** `ai.memoryUpdate` 入参。 */
export const memoryUpdateSchema = z.object({
  id: idSchema,
  text: z.string().min(1, '记忆内容不能为空').max(2000, '记忆内容不能超过 2000 个字符'),
})

/** `ai.memoryRemove` / 候选确认/跳过 共用入参。 */
export const memoryIdSchema = z.object({ id: idSchema })
