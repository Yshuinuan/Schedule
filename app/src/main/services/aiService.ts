import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  AiKeyStatusDto,
  AiPlanDto,
  AiRetryMessageResult,
  AiSendResult,
  AiStateDto,
  AiStepDto,
  AppError,
  ChatMessageAction,
  ChatMessageDto,
  DailyBriefDto,
  MemoryDto,
} from '../../shared/api'
import { AppErrorException, appError, toAppError, throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import {
  clearAiSession,
  clearMemoryCandidates,
  clearMemories,
  deleteMemoryCandidateRow,
  deleteMemoryRow,
  findAiMessageById,
  findAiPlanById,
  findAiStepById,
  findAiStepOp,
  findDailyBriefRow,
  listAiPlans,
  findMemoryById,
  findMemoryCandidateById,
  insertAiMessage,
  insertAiPlan,
  insertAiStep,
  insertAiStepOp,
  insertMemory,
  listAiMessages,
  listMemories,
  listPendingMemoryCandidates,
  recomputeAiPlanState,
  updateAiMessageState,
  updateAiStepState,
  updateMemoryRow,
  upsertDailyBrief,
} from '../db/repositories/aiRepository'
import type { Clock } from './clock'
import { isDsml, toolWireName } from './ai/deepseekCalls'
import type { AiAdapter, AiChatMessage, AiChatToolCall, AiToolCall, WritePreview } from './ai/types'
import {
  AI_TOOL_DEFINITIONS,
  buildWritePreview,
  executeQueryTool,
  executeWriteTool,
  payloadHashOf,
  QUERY_TOOL_NAMES,
  summarizeToolResult,
  validateToolCall,
  WRITE_TOOL_NAMES,
  type AiToolContext,
} from './ai/tools'
import { normalizeApiKey, type SecretStore } from './ai/secretStore'
import { findItemById } from '../db/repositories/itemRepository'
import { findFixedEventById } from '../db/repositories/eventRepository'
import { findPlanBlockById } from '../db/repositories/planBlockRepository'
import type { BoardService } from './boardService'
import type { ArchiveService } from './archiveService'
import type { CalendarService } from './calendarService'
import type { DocumentService } from './documentService'
import type { EventNoteService } from './eventNoteService'
import type { ItemService } from './itemService'
import type { ResourceService } from './resourceService'
import type { SchedulingService } from './schedulingService'
import type { ItemActivityService } from './transitionService'

/**
 * AI 助手服务（阶段 6）：
 * - **Key 安全**：Key 只经注入的 SecretStore（生产 safeStorage）读写；DTO/日志/错误 message 均不含 Key；
 * - 查询工具直接执行，写工具只生成 pending 计划步骤，preview 捕获目标当前 expectedVersion；
 * - confirm 按 preview 版本校验后调用**既有业务服务**；同 step 重放直接返回已存结果（`ai_step_op`），
 *   载荷哈希不同 → INVALID_INPUT；
 * - clearSession 只清会话（消息/计划/步骤/操作记录），不碰业务表、memory、daily_brief。
 */

const previewClaim = /已生成\s*\d+\s*步待确认操作|确认后才会写库/
const legacyError = /此前的工具调用格式异常，未执行。/g
/** 旧版把原生工具调用当普通文本落库的残迹（如「[工具调用] query_schedule」），不能再进入上下文。 */
const legacyToolEcho = /^\[工具调用\]/
/**
 * 模型没有调用任何工具，却用文字声称「已执行/已新建/已修改…」。
 * 实际没有写入任何东西——这种回复既不能落库当成功，也不能直接展示给用户。
 */
const executionClaim =
  /^(?:已执行|已取消|待确认|部分处理)[：:]|^(?:好的[，,。\s]*)?(?:我)?(?:已经|已|刚刚)\s*(?:帮你|为你|给你)?\s*(?:新建|创建|添加|删除|重命名|改名|修改|更新|保存|存入|归档|安排|记录|标记|设置)/

/** 一轮用户请求内允许模型连续「查询 → 看结果 → 再调用」的最多轮数（防止模型反复查同一件事）。 */
const MAX_TOOL_ROUNDS = 4
/** 回传给模型的单次查询结果长度上限（字符），避免超长白板/日历塞爆上下文。 */
const TOOL_RESULT_LIMIT = 6000

interface PendingWrite {
  readonly call: AiToolCall
  readonly argsPreview: string
  readonly preview: WritePreview
}

/** 一轮用户消息的最终结果：模型文本、已执行查询摘要、待确认写操作。 */
interface TurnResult {
  readonly text: string
  readonly querySummaries: string[]
  readonly writes: PendingWrite[]
}

function toolResultContent(result: unknown): string {
  let raw: string
  try {
    raw = JSON.stringify(result) ?? 'null'
  } catch {
    raw = String(result)
  }
  return raw.length > TOOL_RESULT_LIMIT ? raw.slice(0, TOOL_RESULT_LIMIT) + '…（已截断）' : raw
}

function cleanReply(text: string): string {
  return text.replace(legacyError, '').trim()
}

const MAX_USER_TEXT_LENGTH = 4000
export const DEFAULT_AI_MODEL = 'deepseek-chat'

export const AI_SYSTEM_PROMPT = [
  '你是本地日程记录软件里的 AI 助手。',
  '只使用提供的工具；查询类工具可以直接调用，写操作会生成待用户确认的计划。',
  '请求操作时用原生工具调用，不在正文输出工具标记或参数。未确认前不要声称已保存。日期或时段不明确时先询问。',
  '仅处理最后一条用户请求。历史操作只作上下文，不重复创建。不要模拟系统提示、操作预览或确认状态。',
  '需要引用具体事项、日程或资源时，先调用查询工具取得标识（id），再调用写工具；查询结果会返回给你。不要凭空编造 id。',
  '只有调用工具才会真正产生操作；只回复文字不会新建、修改或删除任何东西。不要回复「已执行」「已新建」「已保存」这类字样——写操作由系统生成待确认计划卡，由用户点击确认。',
  '历史里带「〔系统记录〕」的句子是系统对过往计划的状态说明，不是你说过的话，不要模仿这种写法。',
  '回答简洁、中文；不要编造工具结果。',
].join('\n')

export interface AiServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
  readonly services: {
    readonly items: ItemService
    readonly activity: ItemActivityService
    readonly boards: BoardService
    readonly archives: ArchiveService
    readonly calendar: CalendarService
    readonly blocks: SchedulingService
    readonly documents: DocumentService
    readonly resources: ResourceService
    readonly eventNotes: EventNoteService
  }
  readonly secretStore: SecretStore
  /** 每次请求时决定适配器（生产按 Key 有/无返回 deepseek 或 fail-fast）。 */
  readonly getAdapter: () => AiAdapter
  readonly model?: string
  /** true 时未配置 Key 的 send 直接 API_FAILED（生产）；测试注入 mock 时置 false。 */
  readonly requireApiKey?: boolean
}

export interface AiService {
  state(): AiStateDto
  send(input: { text: string }): Promise<AiSendResult>
  confirm(input: { planId: string; stepIds?: string[] }): AiPlanDto
  cancelStep(input: { stepId: string }): AiPlanDto
  retryStep(input: { stepId: string }): AiPlanDto
  clearSession(): void
  retryMessage(input: { messageId: string }): Promise<AiRetryMessageResult>
  brief(): Promise<DailyBriefDto>
  setApiKey(input: { key: string }): Promise<{ configured: boolean }>
  keyStatus(): Promise<AiKeyStatusDto>
  clearApiKey(): Promise<void>
  memoryList(): MemoryDto[]
  memoryAdd(input: { text: string; topic: string }): MemoryDto
  memoryUpdate(input: { id: string; text: string }): MemoryDto
  memoryRemove(input: { id: string }): void
  memoryClear(): void
  memoryConfirmCandidate(input: { id: string }): MemoryDto
  memorySkipCandidate(input: { id: string }): void
}

function normalizeText(raw: unknown, label: string): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value.length === 0) throwAppError('INVALID_INPUT', `${label}不能为空`, false)
  return value
}

export function createAiService({
  db,
  clock,
  services,
  secretStore,
  getAdapter,
  model = DEFAULT_AI_MODEL,
  requireApiKey = true,
}: AiServiceDeps): AiService {
  function toolContext(): AiToolContext {
    return { today: clock.today(), db, services }
  }

  /** Key 只在内存缓存一份（异步 safeStorage 读取一次）；用于错误脱敏与状态查询。 */
  let cachedApiKey: string | null | undefined = undefined

  async function resolveApiKey(): Promise<string | null> {
    if (cachedApiKey === undefined) {
      cachedApiKey = await secretStore.loadApiKey()
    }
    return cachedApiKey
  }

  /** 任何对外错误都经过脱敏：把当前 Key 明文替换为 ***。 */
  function sanitizeError(error: unknown): AppError {
    const apiKey = cachedApiKey ?? null
    let base: AppError
    if (error instanceof AppErrorException) base = error.appError
    else base = toAppError(error)
    if (apiKey !== null && apiKey.length > 0) {
      const redacted = base.message.split(apiKey).join('***')
      if (redacted !== base.message) return { ...base, message: redacted }
    }
    return base
  }

  function sanitizedException(error: unknown): AppErrorException {
    return new AppErrorException(sanitizeError(error))
  }

  async function requireApiKeyIfNeeded(): Promise<void> {
    if (!requireApiKey) return
    if ((await resolveApiKey()) === null) {
      throwAppError('API_FAILED', '尚未配置 DeepSeek API Key，请先在 AI 设置中填写', false)
    }
  }

  function currentAdapter(): AiAdapter {
    return getAdapter()
  }

  // 以真实计划关联为准。历史异常仅修正展示，不重写原始消息或自动执行。
  function conversation(plans: AiPlanDto[]) {
    const byMessage = new Map(plans.map(plan => [plan.messageId, plan]))
    const messages = listAiMessages(db)
    return messages.map((message, index) => {
      if (message.role === 'user') return message
      const plan = byMessage.get(message.id)
      if (plan) {
        return {
          ...message,
          planId: plan.id,
          actions: 'plan' as const,
          body: previewClaim.test(message.body) || message.body === '操作明细见下方卡片。' ? '' : message.body,
        }
      }
      if (
        isDsml(message.body) ||
        previewClaim.test(message.body) ||
        legacyToolEcho.test(message.body.trim()) ||
        executionClaim.test(message.body.trim())
      ) {
        const prior = messages[index - 1]
        const retryText = prior?.role === 'user' && !prior.planId ? prior.body : undefined
        return { ...message, actions: 'none' as const, body: '这条回复没有生成有效操作，未写入。', retryText }
      }
      return { ...message, body: cleanReply(message.body) }
    })
  }

  function historyMessages(current: ChatMessageDto): AiChatMessage[] {
    const plans = listAiPlans(db)
    const byMessage = new Map(plans.map(plan => [plan.messageId, plan]))
    const messages = listAiMessages(db).filter(row => row.seq <= current.seq)
    const history: AiChatMessage[] = []
    for (const [index, message] of messages.entries()) {
      if (message.id !== current.id && message.requestState !== 'done') continue
      const plan = byMessage.get(message.id)
      if (plan) {
        const labels = { done: '已完成', cancelled: '已取消', pending: '待用户确认', partial: '部分完成' }
        history.push({
          role: 'assistant',
          content: `〔系统记录〕此前的操作计划（${labels[plan.state]}）：${plan.steps.map(step => step.argsPreview).join('；')}`,
        })
        continue
      }
      if (
        message.role === 'assistant' &&
        (isDsml(message.body) ||
          previewClaim.test(message.body) ||
          legacyToolEcho.test(message.body.trim()) ||
          executionClaim.test(message.body.trim()))
      ) {
        if (messages[index - 1]?.role === 'user' && history.at(-1)?.role === 'user') history.pop()
        continue
      }
      const content = message.role === 'assistant' ? cleanReply(message.body) : message.body
      if (content) history.push({ role: message.role, content })
    }
    return history
  }

  async function completeWithSanitization(messages: AiChatMessage[], tools = AI_TOOL_DEFINITIONS) {
    try {
      return await currentAdapter().complete({
        messages,
        tools,
        systemPrompt: AI_SYSTEM_PROMPT + '\n本地今天是 ' + clock.today() + '。',
      })
    } catch (error) {
      throw sanitizedException(new AppErrorException(sanitizeError(error)))
    }
  }

  /**
   * 跑一轮用户消息：模型可以连续多轮「查询 → 看结构化结果 → 再调用」。
   * - 查询工具立即执行，**结构化结果回传模型**（含事项/日程/资源 id），同类摘要去重；
   * - 一旦出现写工具，立即收束为待确认写操作（不再继续下一轮）；
   * - 无工具调用时以模型文本收尾；
   * - 最多 MAX_TOOL_ROUNDS 轮，防止模型反复查同一件事。
   */
  async function runToolLoop(history: AiChatMessage[]): Promise<TurnResult> {
    const ctx = toolContext()
    const convo: AiChatMessage[] = [...history]
    const querySummaries: string[] = []
    let lastText = ''
    let repaired = false
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      // 传快照：适配器/测试记录到的是该轮真实看到的上下文，后续轮次不污染旧快照。
      const completion = await completeWithSanitization([...convo])
      lastText = completion.text
      const validated: AiToolCall[] = completion.toolCalls.map((call) =>
        validateToolCall({ callId: call.callId, name: call.name, arguments: call.arguments }),
      )
      if (validated.length === 0) {
        // 模型只回文字却声称「已执行/已新建…」（常见于模仿历史里的计划记录）：没调用工具就没发生任何写入。
        // 给它一次纠正机会；仍不调用工具则交给 applyCompletion 拒绝，绝不把假成功写进会话。
        if (!repaired && executionClaim.test(cleanReply(completion.text))) {
          repaired = true
          convo.push({ role: 'assistant', content: completion.text })
          convo.push({
            role: 'user',
            content:
              '（系统提示）你刚才没有调用任何工具，只回复了文字，所以没有任何实际变更。' +
              '如果用户要求执行操作，请调用对应工具生成待确认计划；如果做不到，请如实说明，不要声称已执行。',
          })
          continue
        }
        return { text: completion.text, querySummaries, writes: [] }
      }

      const writes: PendingWrite[] = []
      const queries: Array<{ call: AiToolCall; result: unknown }> = []
      for (const call of validated) {
        if (QUERY_TOOL_NAMES.has(call.name)) {
          const result = executeQueryTool(call.name, call.arguments, ctx)
          const summary = summarizeToolResult(call.name, result, ctx.today)
          if (!querySummaries.includes(summary)) querySummaries.push(summary)
          queries.push({ call, result })
        } else if (WRITE_TOOL_NAMES.has(call.name)) {
          const built = buildWritePreview(call.name, call.arguments, ctx)
          writes.push({ call, ...built })
        }
      }
      if (writes.length > 0) return { text: completion.text, querySummaries, writes }

      // 纯查询：把 assistant 的 tool_calls 与 tool 结果按对话协议回传，让模型基于真实 id 继续。
      const toolCalls: AiChatToolCall[] = queries.map(({ call }) => ({
        id: call.callId,
        name: toolWireName(call.name),
        arguments: JSON.stringify(call.arguments),
      }))
      convo.push({ role: 'assistant', content: '', toolCalls })
      for (const { call, result } of queries) {
        convo.push({ role: 'tool', toolCallId: call.callId, content: toolResultContent(result) })
      }
    }
    return { text: lastText, querySummaries, writes: [] }
  }

  /**
   * 落库一次用户请求的结果：助手消息 +（有写操作时）pending 计划。
   * @returns 助手消息与计划（无写操作时 plan=null）
   */
  function applyCompletion(
    userMessage: ChatMessageDto,
    outcome: TurnResult,
  ): { replies: ChatMessageDto[]; plan: AiPlanDto | null } {
    const { text, querySummaries, writes } = outcome
    const reply = cleanReply(text)
    if (!writes.length && executionClaim.test(reply)) {
      throwAppError('API_FAILED', '模型没有调用工具却声称已执行，未写入任何内容，请重试。', false)
    }
    if (!writes.length && (previewClaim.test(reply) || (!reply && !querySummaries.length))) {
      throwAppError('API_FAILED', '模型没有返回有效操作，未写入。请重试。', false)
    }
    // 系统事实标记：由主进程按这一轮实际发生的事决定，不看模型措辞。
    const actions: ChatMessageAction = writes.length > 0 ? 'plan' : querySummaries.length > 0 ? 'query' : 'none'
    const lines = writes.length ? querySummaries : [reply, ...querySummaries].filter(Boolean)
    const bodyText = lines.join('\n\n') || '操作明细见下方卡片。'
    // 没有任何工具调用/查询的纯文字回复：主进程强制加系统前缀，模型无法改写它。
    const body = actions === 'none' ? '未执行任何操作：' + bodyText : bodyText
    return withImmediateTransaction(db, () => {
      const assistant = insertAiMessage(db, {
        id: randomUUID(),
        role: 'assistant',
        body,
        requestState: 'done',
        actions,
        createdAt: clock.now().toISOString(),
      })

      let plan: AiPlanDto | null = null
      if (writes.length > 0) {
        const planId = randomUUID()
        insertAiPlan(db, { id: planId, messageId: assistant.id, state: 'pending', createdAt: clock.now().toISOString() })
        writes.forEach((write, index) => {
          insertAiStep(db, {
            id: randomUUID(),
            planId,
            ordinal: index,
            tool: write.call.name,
            argsJson: stableArgs(write.call.arguments),
            argsPreview: write.argsPreview,
            previewJson: JSON.stringify(write.preview),
            state: 'pending',
            createdAt: clock.now().toISOString(),
          })
        })
        plan = findAiPlanById(db, planId)
      }
      updateAiMessageState(db, userMessage.id, 'done', plan?.id ?? null)
      return { replies: [assistant], plan }
    })
  }

  function stableArgs(args: Record<string, unknown>): string {
    // 与 payloadHashOf 使用同一 canonical 序列化口径。
    const sortValue = (value: unknown): unknown => {
      if (value === null || typeof value !== 'object') return value
      if (Array.isArray(value)) return value.map(sortValue)
      const record = value as Record<string, unknown>
      const sorted: Record<string, unknown> = {}
      for (const key of Object.keys(record).sort()) sorted[key] = sortValue(record[key])
      return sorted
    }
    return JSON.stringify(sortValue(args))
  }

  function payloadHashOfStep(step: AiStepDto, args: Record<string, unknown>): string {
    void step
    return payloadHashOf(args)
  }

  /**
   * 校验 version 锁并执行单个 pending/failed 步骤（confirm 与 retryStep 共用）。
   * 幂等：已有 step_op 且载荷一致 → 直接复用结果。
   */
  function executeStep(stepId: string): void {
    const step = findAiStepById(db, stepId)
    if (step === null) throwAppError('INVALID_INPUT', '要执行的步骤不存在', false)
    const args = JSON.parse(step.argsJson) as Record<string, unknown>
    const preview = step.preview as unknown as WritePreview
    const hash = payloadHashOfStep(step, args)

    const existingOp = findAiStepOp(db, step.id)
    if (existingOp !== null) {
      if (existingOp.payloadHash !== hash) {
        throwAppError('INVALID_INPUT', '同一操作 ID 的载荷与已执行记录不一致，拒绝重放', false)
      }
      updateAiStepState(db, step.id, 'done', null)
      return
    }

    // 版本锁：预览后被改过 → STALE_VERSION（conflict 带最新对象），不强行写。
    if (preview.expectedVersion !== null) {
      if ((preview.tool === 'block.save' || preview.tool === 'block.delete') && preview.blockId !== null) {
        const block = findPlanBlockById(db, preview.blockId)
        if (block === null || block.version !== preview.expectedVersion) {
          throwAppError('STALE_VERSION', '时间块在预览后已被修改，请重新生成计划', false, block ?? undefined)
        }
      } else if (preview.targetEventId !== null) {
        // calendar.saveEvent（改期）/ calendar.deleteEvent：按预览锁定的日程版本校验。
        const event = findFixedEventById(db, preview.targetEventId)
        if (event === null || event.version !== preview.expectedVersion) {
          throwAppError('STALE_VERSION', '日程在预览后已被修改，请重新生成计划', false, event ?? undefined)
        }
      } else if (preview.docId !== null) {
        // document.save / document.archive：按预览锁定的文档版本校验。
        const doc = services.documents.detail(preview.docId).doc
        if (doc.version !== preview.expectedVersion) {
          throwAppError('STALE_VERSION', '文档在预览后已被修改，请重新生成计划', false, doc)
        }
      } else if (preview.targetItemId !== null) {
        const item = findItemById(db, preview.targetItemId)
        if (item === null || item.version !== preview.expectedVersion) {
          throwAppError('STALE_VERSION', '事项在预览后已被修改，请重新生成计划', false, item ?? undefined)
        }
      }
    }

    const result = executeWriteTool(step.tool, preview, toolContext())
    insertAiStepOp(db, step.id, hash, JSON.stringify(result ?? null), clock.now().toISOString())
    updateAiStepState(db, step.id, 'done', null)
  }

  function planForStep(stepId: string): AiPlanDto {
    const step = findAiStepById(db, stepId)
    if (step === null) throwAppError('INVALID_INPUT', '步骤不存在', false)
    const plan = findAiPlanById(db, step.planId)
    if (plan === null) throwAppError('INVALID_INPUT', '步骤所属计划不存在', false)
    return plan
  }
  void planForStep

  return {
    state() {
      const plans = listAiPlans(db)
      return {
        messages: conversation(plans),
        plans,
        plan: plans.at(-1) ?? null,
        memories: listMemories(db),
        candidates: listPendingMemoryCandidates(db),
      }
    },

    async send(input) {
      const text = normalizeText(input.text, '消息内容')
      if (text.length > MAX_USER_TEXT_LENGTH) {
        throwAppError('INVALID_INPUT', `消息不能超过 ${String(MAX_USER_TEXT_LENGTH)} 个字符`, false)
      }
      await requireApiKeyIfNeeded()
      const userMessage = insertAiMessage(db, {
        id: randomUUID(),
        role: 'user',
        body: text,
        requestState: 'pending',
        createdAt: clock.now().toISOString(),
      })
      try {
        const outcome = await runToolLoop(historyMessages(userMessage))
        const { replies, plan } = applyCompletion(userMessage, outcome)
        const updatedUser = findAiMessageById(db, userMessage.id) ?? userMessage
        return { userMessage: updatedUser, replies, plan }
      } catch (error) {
        updateAiMessageState(db, userMessage.id, 'failed', null)
        const sanitized = sanitizeError(error)
        throw new AppErrorException(appError('API_FAILED', sanitized.message, sanitized.retryable))
      }
    },

    confirm(input) {
      const plan = findAiPlanById(db, input.planId)
      if (plan === null) throwAppError('INVALID_INPUT', '计划不存在', false)
      const targets: AiStepDto[] = []
      if (input.stepIds !== undefined) {
        for (const stepId of input.stepIds) {
          const step = plan.steps.find((candidate) => candidate.id === stepId)
          if (step === undefined) throwAppError('INVALID_INPUT', '步骤不属于该计划', false)
          targets.push(step)
        }
      } else {
        targets.push(...plan.steps.filter((step) => step.state === 'pending'))
      }

      let firstError: AppError | null = null
      withImmediateTransaction(db, () => {
        for (const step of targets) {
          const current = findAiStepById(db, step.id)
          if (current === null) continue
          if (current.state === 'done') {
            // 显式重放已执行步骤：核对载荷一致后直接成功（不重复执行）。
            const args = JSON.parse(current.argsJson) as Record<string, unknown>
            const op = findAiStepOp(db, current.id)
            if (op === null) {
              firstError ??= { code: 'INVALID_INPUT', message: '已执行步骤缺少操作记录', retryable: false }
              continue
            }
            if (op.payloadHash !== payloadHashOfStep(current, args)) {
              firstError ??= {
                code: 'INVALID_INPUT',
                message: '同一操作 ID 的载荷与已执行记录不一致，拒绝重放',
                retryable: false,
              }
            }
            continue
          }
          if (current.state !== 'pending') continue
          try {
            executeStep(current.id)
          } catch (error) {
            const sanitized = sanitizeError(error)
            updateAiStepState(db, current.id, 'failed', sanitized.message)
            firstError ??= sanitized
          }
        }
        recomputeAiPlanState(db, input.planId)
      })
      if (firstError !== null) throw new AppErrorException(firstError)
      const updated = findAiPlanById(db, input.planId)
      if (updated === null) throw new Error('确认计划后未能读回，数据库状态异常')
      return updated
    },

    cancelStep(input) {
      const step = findAiStepById(db, input.stepId)
      if (step === null) throwAppError('INVALID_INPUT', '步骤不存在', false)
      if (step.state !== 'pending') throwAppError('INVALID_INPUT', '只有待确认的步骤可以取消', false)
      return withImmediateTransaction(db, () => {
        updateAiStepState(db, step.id, 'cancelled', null)
        recomputeAiPlanState(db, step.planId)
        const plan = findAiPlanById(db, step.planId)
        if (plan === null) throw new Error('取消步骤后未能读回计划，数据库状态异常')
        return plan
      })
    },

    retryStep(input) {
      const step = findAiStepById(db, input.stepId)
      if (step === null) throwAppError('INVALID_INPUT', '步骤不存在', false)
      if (step.state !== 'failed') throwAppError('INVALID_INPUT', '只有失败的步骤可以重试', false)
      return withImmediateTransaction(db, () => {
        updateAiStepState(db, step.id, 'pending', null)
        try {
          executeStep(step.id)
        } catch (error) {
          const sanitized = sanitizeError(error)
          updateAiStepState(db, step.id, 'failed', sanitized.message)
        }
        recomputeAiPlanState(db, step.planId)
        const plan = findAiPlanById(db, step.planId)
        if (plan === null) throw new Error('重试步骤后未能读回计划，数据库状态异常')
        return plan
      })
    },

    clearSession() {
      withImmediateTransaction(db, () => {
        clearAiSession(db)
      })
    },

    async retryMessage(input) {
      const message = findAiMessageById(db, input.messageId)
      if (message === null || message.role !== 'user') {
        throwAppError('INVALID_INPUT', '要重试的用户消息不存在', false)
      }
      if (message.requestState !== 'failed') {
        throwAppError('INVALID_INPUT', '只有失败的消息可以重试', false)
      }
      await requireApiKeyIfNeeded()
      updateAiMessageState(db, message.id, 'pending', null)
      try {
        const outcome = await runToolLoop(historyMessages(message))
        const { replies } = applyCompletion(message, outcome)
        return { replies }
      } catch (error) {
        updateAiMessageState(db, message.id, 'failed', null)
        const sanitized = sanitizeError(error)
        throw new AppErrorException(appError('API_FAILED', sanitized.message, sanitized.retryable))
      }
    },

    async brief() {
      const day = clock.today()
      const existing = findDailyBriefRow(db, day)
      if (existing?.state === 'done' && existing.messageId !== null) {
        const message = findAiMessageById(db, existing.messageId)
        return { day, state: 'done', message }
      }
      upsertDailyBrief(db, day, 'pending', null)
      try {
        const completion = await completeWithSanitization(
          [
            {
              role: 'user',
              content: `请为 ${day} 生成一段简短今日简报（3–5 句，基于今天的日程与事项即可）。`,
            },
          ],
          [],
        )
        const message = insertAiMessage(db, {
          id: randomUUID(),
          role: 'assistant',
          body: completion.text.trim(),
          requestState: 'done',
          actions: 'none',
          createdAt: clock.now().toISOString(),
        })
        upsertDailyBrief(db, day, 'done', message.id)
        return { day, state: 'done', message }
      } catch {
        upsertDailyBrief(db, day, 'failed', null)
        return { day, state: 'failed', message: null }
      }
    },

    async setApiKey(input) {
      const apiKey = normalizeApiKey(input.key)
      cachedApiKey = apiKey
      await secretStore.saveApiKey(apiKey)
      return { configured: true }
    },

    async keyStatus() {
      return { configured: (await resolveApiKey()) !== null, model }
    },

    async clearApiKey() {
      cachedApiKey = null
      await secretStore.clearApiKey()
    },

    memoryList() {
      return listMemories(db)
    },

    memoryAdd(input) {
      const text = normalizeText(input.text, '记忆内容')
      const topic = typeof input.topic === 'string' ? input.topic.trim() : ''
      const memory: MemoryDto = {
        id: randomUUID(),
        text,
        topic,
        updatedAt: clock.now().toISOString(),
      }
      insertMemory(db, memory)
      return memory
    },

    memoryUpdate(input) {
      const current = findMemoryById(db, input.id)
      if (current === null) throwAppError('INVALID_INPUT', '记忆不存在', false)
      const text = normalizeText(input.text, '记忆内容')
      const updatedAt = clock.now().toISOString()
      updateMemoryRow(db, input.id, text, current.topic, updatedAt)
      return { ...current, text, updatedAt }
    },

    memoryRemove(input) {
      if (findMemoryById(db, input.id) === null) throwAppError('INVALID_INPUT', '记忆不存在', false)
      deleteMemoryRow(db, input.id)
    },

    memoryClear() {
      withImmediateTransaction(db, () => {
        clearMemories(db)
        clearMemoryCandidates(db)
      })
    },

    memoryConfirmCandidate(input) {
      const candidate = findMemoryCandidateById(db, input.id)
      if (candidate === null) {
        throwAppError('INVALID_INPUT', '候选记忆不存在', false)
      }
      return withImmediateTransaction(db, () => {
        const memory: MemoryDto = {
          id: randomUUID(),
          text: candidate.summary,
          topic: candidate.topic,
          updatedAt: clock.now().toISOString(),
        }
        insertMemory(db, memory)
        deleteMemoryCandidateRow(db, input.id)
        return memory
      })
    },

    memorySkipCandidate(input) {
      if (findMemoryCandidateById(db, input.id) === null) {
        throwAppError('INVALID_INPUT', '候选记忆不存在', false)
      }
      deleteMemoryCandidateRow(db, input.id)
    },
  }
}

export type { AiToolContext }
