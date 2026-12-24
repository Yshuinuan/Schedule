import type { AiToolName } from '../../../shared/api'
import { AppErrorException, throwAppError } from '../../../shared/validation'
import { isDsml, readToolCalls, toolWireName, type DeepSeekCall } from './deepseekCalls'
import type { AiAdapter, AiAdapterInput, AiChatMessage, AiCompletion } from './types'

/**
 * 真实 DeepSeek 适配器（OpenAI 兼容 /chat/completions）。
 *
 * - 模型从配置读（默认 `deepseek-chat`）；Key 由注入的 `getApiKey()` 提供，
 *   **不落日志、不进错误 message**（错误消息统一脱敏）；
 * - 认证失败/限流/超时/工具参数非法 → `API_FAILED`（可读消息，不含 Key）；
 * - 网络错误只**重发推理请求**（最多 2 次）；已执行的业务操作由 confirm 的
 *   step 幂等记录对账，不由适配器负责。
 */

const DEFAULT_TIMEOUT_MS = 60_000
const MAX_NETWORK_RETRIES = 2

export interface DeepSeekAdapterOptions {
  readonly getApiKey: () => string | null | Promise<string | null>
  readonly model?: string
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly fetchFn?: typeof fetch
  /** 测试/排查用的轻量日志（不含 Key）。 */
  readonly log?: (message: string) => void
}

interface DeepSeekResponse {
  readonly choices?: Array<{
    readonly finish_reason?: string
    readonly message?: {
      readonly content?: string | null
      readonly tool_calls?: DeepSeekCall[]
    }
  }>
}

function redact(message: string, apiKey: string | null): string {
  if (apiKey === null || apiKey.length === 0) return message
  return message.split(apiKey).join('***')
}

function isNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|network/i.test(message)
}

export function createDeepSeekAdapter({
  getApiKey,
  model = 'deepseek-chat',
  baseUrl = 'https://api.deepseek.com',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn = fetch,
  log = (message) => console.warn(message),
}: DeepSeekAdapterOptions): AiAdapter {
  async function requestOnce(input: AiAdapterInput, apiKey: string): Promise<AiCompletion> {
    // DeepSeek 不接受内部工具名中的点。只允许反查本次请求实际声明的工具。
    const toolNames = new Map<string, AiToolName>()
    const tools = input.tools.map(({ name, description, parameters }) => {
      const alias = toolWireName(name)
      if (!/^[a-zA-Z0-9_-]+$/.test(alias) || toolNames.has(alias)) {
        throwAppError('API_FAILED', 'DeepSeek 工具名称无效或重复', false)
      }
      toolNames.set(alias, name)
      return { type: 'function', function: { name: alias, description, parameters } }
    })
    // 多轮工具对话：assistant 的 tool_calls 与随后的 tool 消息按 OpenAI 兼容格式原样回传。
    const toWireMessage = (message: AiChatMessage): Record<string, unknown> => {
      if (message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0) {
        return {
          role: 'assistant',
          content: message.content,
          tool_calls: (message.toolCalls ?? []).map(call => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          })),
        }
      }
      if (message.role === 'tool') {
        return { role: 'tool', tool_call_id: message.toolCallId ?? '', content: message.content }
      }
      return { role: message.role, content: message.content }
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchFn(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: input.systemPrompt },
            ...input.messages
              .filter(message => message.role !== 'assistant' || (message.toolCalls?.length ?? 0) > 0 || !isDsml(message.content))
              .map(toWireMessage),
          ],
          ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
          temperature: 0.2,
        }),
        signal: controller.signal,
      })

      if (response.status === 401 || response.status === 403) {
        throwAppError('API_FAILED', 'DeepSeek 认证失败，请检查 API Key 是否正确', false)
      }
      if (response.status === 429) {
        throwAppError('API_FAILED', 'DeepSeek 请求过于频繁（限流），请稍后重试', true)
      }
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throwAppError(
          'API_FAILED',
          `DeepSeek 请求失败（HTTP ${String(response.status)}）：${redact(text, apiKey).slice(0, 200)}`,
          response.status >= 500,
        )
      }

      const body = (await response.json()) as DeepSeekResponse
      const choice = body?.choices?.[0]
      const message = choice?.message
      if (!message || choice?.finish_reason === 'length' || choice?.finish_reason === 'content_filter') {
        throwAppError('API_FAILED', 'DeepSeek 回复不完整，未执行操作，请重新发送', false)
      }
      const content = typeof message.content === 'string' ? message.content : ''
      const toolCalls = readToolCalls(content, message.tool_calls, toolNames)
      const text = isDsml(content) ? '' : content
      if (!toolCalls.length && (!text.trim() || choice?.finish_reason === 'tool_calls')) {
        throwAppError('API_FAILED', 'DeepSeek 未返回有效回复，请重新发送', false)
      }
      return { text, toolCalls }
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async complete(input) {
      const apiKey = await getApiKey()
      if (apiKey === null || apiKey.length === 0) {
        throwAppError('API_FAILED', '尚未配置 DeepSeek API Key，请先在 AI 设置中填写', false)
      }
      let lastError: unknown = null
      for (let attempt = 0; attempt <= MAX_NETWORK_RETRIES; attempt += 1) {
        try {
          return await requestOnce(input, apiKey)
        } catch (error) {
          lastError = error
          if (error instanceof AppErrorException || !isNetworkError(error) || attempt === MAX_NETWORK_RETRIES) break
          log(`DeepSeek 网络错误，重发推理请求（第 ${String(attempt + 1)} 次重试）`)
        }
      }
      if (lastError !== null && typeof lastError === 'object' && 'appError' in lastError) throw lastError
      const detail = lastError instanceof Error ? lastError.message : String(lastError)
      throwAppError('API_FAILED', redact(`DeepSeek 请求失败：${detail}`, apiKey), true)
    },
  }
}
