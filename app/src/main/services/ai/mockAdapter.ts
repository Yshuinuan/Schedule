import type { AiToolName } from '../../../shared/api'
import type { AiAdapter, AiAdapterInput, AiCompletion, AiToolCall } from './types'

/**
 * 离线 mock 适配器（确定性剧本）：单测与离线演示使用，**不联网**。
 * 通过 `handler` 按输入（最后一条用户消息）返回固定回复；缺省工具调用为空。
 */
export interface MockReply {
  readonly text: string
  readonly toolCalls?: readonly Omit<AiToolCall, 'callId'>[] | readonly AiToolCall[]
}

export type MockHandler = (input: AiAdapterInput) => MockReply | Promise<MockReply>

export function createMockAdapter(handler: MockHandler): AiAdapter {
  let callIndex = 0
  return {
    async complete(input) {
      const reply = await handler(input)
      callIndex += 1
      const toolCalls: AiToolCall[] = (reply.toolCalls ?? []).map((call, index) => ({
        callId: 'mock-call-' + String(callIndex) + '-' + String(index),
        name: call.name as AiToolName,
        arguments: (call as { arguments?: Record<string, unknown> }).arguments ?? {},
      }))
      return { text: reply.text, toolCalls } satisfies AiCompletion
    },
  }
}

/**
 * 关键词剧本（默认 mock）：按最后一条用户消息里的关键词匹配固定工具调用，
 * 便于离线演示「今天板上有什么」「新建任务…」「完成任务…」等常见说法。
 */
export function createKeywordMockAdapter(
  script: ReadonlyArray<{ readonly keywords: readonly string[]; readonly reply: MockReply }>,
): AiAdapter {
  return createMockAdapter((input) => {
    const lastUser = [...input.messages].reverse().find((message) => message.role === 'user')
    const text = lastUser?.content ?? ''
    for (const entry of script) {
      if (entry.keywords.some((keyword) => text.includes(keyword))) {
        return entry.reply
      }
    }
    return {
      text: '我可以帮你查看今天白板/便签框、安排任务与时间块，或新建文档。请告诉我具体要做什么。',
      toolCalls: [],
    }
  })
}
