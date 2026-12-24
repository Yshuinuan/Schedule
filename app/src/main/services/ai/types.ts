import type { AiToolName } from '../../../shared/api'

/** 发给模型的一次工具调用（回传多轮对话时必须与随后的 tool 消息成对）。 */
export interface AiChatToolCall {
  /** 模型给的调用 id（tool 消息用同一个 id 对账）。 */
  readonly id: string
  /** 发给模型时的工具名（内部名里的点换成下划线）。 */
  readonly name: string
  /** 参数 JSON 文本。 */
  readonly arguments: string
}

/** AI 适配器抽象（真实 DeepSeek 与离线 mock 共用；单测全部走 mock，不联网）。 */
export interface AiChatMessage {
  readonly role: 'user' | 'assistant' | 'tool'
  readonly content: string
  /** assistant 发起的工具调用（多轮查询回传）。 */
  readonly toolCalls?: readonly AiChatToolCall[]
  /** role='tool' 时：对应的调用 id。 */
  readonly toolCallId?: string
}

/** 工具定义（JSON Schema 形式传给模型；执行侧另有 Zod 校验）。 */
export interface AiToolDefinition {
  readonly name: AiToolName
  readonly description: string
  readonly parameters: Record<string, unknown>
}

export interface AiToolCall {
  readonly callId: string
  readonly name: AiToolName
  readonly arguments: Record<string, unknown>
}

export interface AiAdapterInput {
  readonly messages: readonly AiChatMessage[]
  readonly tools: readonly AiToolDefinition[]
  readonly systemPrompt: string
}

export interface AiCompletion {
  readonly text: string
  readonly toolCalls: readonly AiToolCall[]
}

export interface AiAdapter {
  complete(input: AiAdapterInput): Promise<AiCompletion>
}

/** 写操作计划步骤的 preview 形状（confirm 按这里的 expectedVersion 锁版本）。 */
export interface WritePreview {
  readonly tool: AiToolName
  /** 目标标识：事项/文档/块（创建类没有 targetId）。 */
  readonly targetItemId: string | null
  readonly docId: string | null
  readonly blockId: string | null
  /** 目标固定日程（calendar.saveEvent 改期 / calendar.deleteEvent / event.createLinkedNote 用）。 */
  readonly targetEventId: string | null
  /** 目标当前版本（存在目标时必填；创建类为 null）。 */
  readonly expectedVersion: number | null
  readonly before: Record<string, unknown> | null
  readonly after: Record<string, unknown>
  /** `calendar.deleteEvent` 专用：删除前该日程的联建便签数（R23 影响面提示）。 */
  readonly linkedNoteCount?: number
  /**
   * 执行所需的精确入参（**不参与计划卡展示**；before/after 只放人类可读摘要）。
   * 例：`document.save` 的完整正文、`item.updateDeadline` 是否显式给了 dueTime/priority。
   */
  readonly exec?: Record<string, unknown>
}
