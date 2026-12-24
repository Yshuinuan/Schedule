import type { AiToolName } from '../../../shared/api'
import { throwAppError } from '../../../shared/validation'
import type { AiToolCall } from './types'

export interface DeepSeekCall {
  readonly id?: string
  readonly function?: { readonly name?: string; readonly arguments?: string }
}

const marker = /<\/?[｜|]{1,2}DSML[｜|]{1,2}/

/** 内部工具名里的点换成下划线（DeepSeek 函数名只允许字母数字/下划线/连字符）。 */
export function toolWireName(name: string): string {
  return name.replaceAll('.', '_')
}

function invalid(): never {
  throwAppError('API_FAILED', 'DeepSeek 返回的工具调用不完整或格式错误，未执行操作，请重新发送', false)
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return invalid()
  }
}

/** 只接受整条模型回复都是调用的情况。部分回复缺少最外层起始标签。 */
function parseDsml(text: string): DeepSeekCall[] {
  let rest = text.trim().replace(/<(\/?)[｜|]{1,2}DSML[｜|]{1,2}\s*/g, '<$1dsml:')
  function take(pattern: RegExp): RegExpExecArray | null {
    const match = pattern.exec(rest)
    if (match) rest = rest.slice(match[0].length).trimStart()
    return match
  }

  const wrapper = take(/^<dsml:(function_calls|calls)>/)
  const calls: DeepSeekCall[] = []
  while (rest.startsWith('<dsml:invoke')) {
    const invoke = take(/^<dsml:invoke\s+name="([a-zA-Z0-9_-]+)"\s*>/)
    if (!invoke) invalid()
    const args = new Map<string, unknown>()
    while (rest.startsWith('<dsml:parameter')) {
      const param = take(/^<dsml:parameter\s+name="(\w+)"\s+string="(true|false)"\s*>([\s\S]*?)<\/dsml:parameter>/)
      if (!param || args.has(param[1]) || /<\/?dsml:/.test(param[3])) invalid()
      args.set(param[1], param[2] === 'true' ? param[3] : parseJson(param[3]))
    }
    if (!take(/^<\/dsml:invoke>/)) invalid()
    calls.push({ function: { name: invoke[1], arguments: JSON.stringify(Object.fromEntries(args)) } })
  }
  const end = take(/^<\/dsml:(function_calls|calls)>/)
  if (!calls.length || rest || !end || (wrapper && wrapper[1] !== end[1])) invalid()
  return calls
}

export function isDsml(text: string): boolean {
  return marker.test(text)
}

export function readToolCalls(
  text: string,
  native: readonly DeepSeekCall[] | undefined,
  names: ReadonlyMap<string, AiToolName>,
): AiToolCall[] {
  if (native != null && !Array.isArray(native)) invalid()
  // 原生 tool_calls 优先，绝不把同一回复中的文本再当成第二组操作。
  const calls = native?.length ? native : isDsml(text) ? parseDsml(text) : []
  return calls.map((call, index) => {
    const name = names.get(call?.function?.name ?? '')
    if (!name) throwAppError('API_FAILED', '模型返回了未声明的工具', false)
    const raw = call.function?.arguments
    if (typeof raw !== 'string') invalid()
    const args = parseJson(raw)
    if (!args || typeof args !== 'object' || Array.isArray(args)) invalid()
    return { callId: call.id ?? 'call-' + index, name, arguments: args as Record<string, unknown> }
  })
}
