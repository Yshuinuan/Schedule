import { createAiHarness } from './testHarness'
import { describe, expect, it, vi } from 'vitest'
import { createDeepSeekAdapter } from '../../../../src/main/services/ai/deepseekAdapter'
import { AI_TOOL_DEFINITIONS } from '../../../../src/main/services/ai/tools'

const input = { systemPrompt: '测试', messages: [], tools: AI_TOOL_DEFINITIONS }

describe('DeepSeek 请求与工具回调', () => {
  it('所有工具名都符合接口限制，查询和写入回调还原为原有名称', async () => {
    let names: string[] = []
    const adapter = createDeepSeekAdapter({
      getApiKey: () => 'test',
      fetchFn: async (_, init) => {
        const body = JSON.parse(String(init?.body)) as { tools: { function: { name: string } }[] }
        names = body.tools.map(tool => tool.function.name)
        const calls = names.map((name, index) => ({
          id: String(index),
          function: { name, arguments: '{"title":"复习"}' },
        }))
        return Response.json({ choices: [{ message: { tool_calls: calls } }] })
      },
    })
    const result = await adapter.complete(input)
    expect(names[0]).toBe('board_get')
    expect(names).toContain('item_createTask')
    expect(new Set(names).size).toBe(input.tools.length)
    for (const name of names) expect(name).toMatch(/^[a-zA-Z0-9_-]+$/)
    expect(result.toolCalls).toEqual(input.tools.map(({ name }, index) => ({
      callId: String(index), name, arguments: { title: '复习' },
    })))
  })

  it('无工具的简报请求省略工具参数，拒绝未声明的回调', async () => {
    let body: unknown
    const adapter = createDeepSeekAdapter({
      getApiKey: () => 'test',
      fetchFn: async (_, init) => {
        body = JSON.parse(String(init?.body))
        const message = { tool_calls: [{ function: { name: 'item_createTask' } }] }
        return Response.json({ choices: [{ message }] })
      },
    })
    await expect(adapter.complete({ ...input, tools: [] })).rejects.toMatchObject({
      appError: { code: 'API_FAILED', retryable: false },
    })
    expect(body).not.toHaveProperty('tools')
    expect(body).not.toHaveProperty('tool_choice')
  })

  it('多轮工具消息按 OpenAI 兼容格式回传（assistant.tool_calls + role=tool）', async () => {
    let payload: { messages?: unknown[] } = {}
    const adapter = createDeepSeekAdapter({
      getApiKey: () => 'test',
      fetchFn: async (_, init) => {
        payload = JSON.parse(String(init?.body)) as { messages?: unknown[] }
        return Response.json({ choices: [{ message: { content: '好的' } }] })
      },
    })
    await adapter.complete({
      ...input,
      messages: [
        { role: 'user', content: '把背单词标记完成' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'call-1', name: 'board_get', arguments: '{"day":"2026-12-24"}' }],
        },
        { role: 'tool', toolCallId: 'call-1', content: '{"items":[{"id":"i1"}]}' },
      ],
    })
    expect(payload.messages).toMatchObject([
      { role: 'system' },
      { role: 'user', content: '把背单词标记完成' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'call-1', type: 'function', function: { name: 'board_get', arguments: '{"day":"2026-12-24"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call-1', content: '{"items":[{"id":"i1"}]}' },
    ])
  })
})

const dsml = `<｜｜DSML｜｜ invoke name="calendar_saveEvent">
<｜｜DSML｜｜ parameter name="eventDay" string="true">2026-12-30</｜｜DSML｜｜ parameter>
<｜｜DSML｜｜ parameter name="title" string="true">离散数学考试</｜｜DSML｜｜ parameter>
<｜｜DSML｜｜ parameter name="allDay" string="false">false</｜｜DSML｜｜ parameter>
<｜｜DSML｜｜ parameter name="startLocal" string="true">12:30</｜｜DSML｜｜ parameter>
<｜｜DSML｜｜ parameter name="endLocal" string="true">14:10</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>`

function mockResponse(message: unknown, finish_reason = 'stop') {
  return createDeepSeekAdapter({
    getApiKey: () => 'test',
    fetchFn: async () => Response.json({ choices: [{ message, finish_reason }] }),
  })
}

describe('DeepSeek 到临时日历的完整执行路径', () => {
  it.each([dsml, '<｜｜DSML｜｜ calls>\n' + dsml])('文本工具调用只生成待确认日程，重复确认不重复写入', async content => {
    const h = await createAiHarness({ adapter: mockResponse({ content }) })
    try {
      const range = { startDay: '2026-12-30', endDay: '2026-12-30' }
      const result = await h.service.send({ text: '30号12点半到14点10分离散数学考试' })
      expect(result.replies[0].body).not.toContain('DSML')
      expect(result.plan?.steps).toHaveLength(1)
      const step = result.plan!.steps[0]
      expect(step).toMatchObject({ state: 'pending', tool: 'calendar.saveEvent' })
      expect(step.argsPreview).toContain('12:30')
      expect(step.argsPreview).toContain('14:10')
      expect(h.calendar.range(range).events).toEqual([])
      const request = { planId: result.plan!.id, stepIds: [step.id] }
      h.service.confirm(request)
      h.service.confirm(request)
      expect(h.calendar.range(range).events).toMatchObject([{
        title: '离散数学考试', eventDay: '2026-12-30', allDay: false,
        startLocal: '2026-12-30T12:30', endLocal: '2026-12-30T14:10',
      }])
    } finally {
      h.cleanup()
    }
  })

  it('原生多工具回复优先，日历和白板取同一天，忽略重复的 DSML 文本', async () => {
    const day = '2026-12-18'
    const adapter = mockResponse({ content: dsml, tool_calls: [
      { function: { name: 'calendar_range', arguments: JSON.stringify({ startDay: day, endDay: day }) } },
      { function: { name: 'board_get', arguments: JSON.stringify({ day }) } },
    ] }, 'tool_calls')
    const h = await createAiHarness({ adapter })
    try {
      const calendar = vi.spyOn(h.calendar, 'range')
      const board = vi.spyOn(h.boards, 'get')
      const result = await h.service.send({ text: '查询明天的日程' })
      expect(result.plan).toBeNull()
      expect(result.replies[0].body).toContain(day + ' 板上有')
      expect(result.replies[0].body).toContain(day + ' 有 0 个日程')
      expect(calendar).toHaveBeenCalledWith({ startDay: day, endDay: day })
      expect(board).toHaveBeenCalledWith(day)
      expect(result.replies[0].body).not.toContain('DSML')
    } finally {
      h.cleanup()
    }
  })

  it.each(['09:00', '25:30', '2026-12-29T17:00'])('无效结束时间 %s 不生成待执行计划', async end => {
    const adapter = mockResponse({ content: dsml.replace('14:10', end) })
    const h = await createAiHarness({ adapter })
    try {
      await expect(h.service.send({ text: '建日程' })).rejects.toMatchObject({ appError: { code: 'API_FAILED' } })
      expect(h.service.state().plan).toBeNull()
    } finally {
      h.cleanup()
    }
  })
})

describe('模型异常回复与网络边界', () => {
  it.each([
    '这是示例：' + dsml, dsml.slice(0, -10), dsml.replace('endLocal', 'startLocal'),
    dsml.replace('calendar_saveEvent', 'other_tool'), dsml.replace('>false<', '>False<'), '',
  ])('拒绝残缺、混杂、重复参数或非白名单调用', async content => {
    await expect(mockResponse({ content }).complete(input)).rejects.toMatchObject({ appError: { code: 'API_FAILED' } })
  })

  it('截断的调用不执行，参数数组不能当成空对象', async () => {
    await expect(mockResponse({ content: dsml }, 'length').complete(input)).rejects.toThrow()
    const adapter = mockResponse({ tool_calls: [{ function: { name: 'board_get', arguments: '[]' } }] })
    await expect(adapter.complete(input)).rejects.toThrow()
  })

  it('用户引用和旧回复不触发操作，历史中的异常模型正文不再回传', async () => {
    let payload = ''
    const adapter = createDeepSeekAdapter({
      getApiKey: () => 'test',
      fetchFn: async (_, init) => {
        payload = String(init?.body)
        return Response.json({ choices: [{ message: { content: '普通回答' } }] })
      },
    })
    const result = await adapter.complete({ ...input, messages: [
      { role: 'assistant', content: dsml }, { role: 'user', content: dsml },
    ] })
    expect(result).toEqual({ text: '普通回答', toolCalls: [] })
    expect(payload.split('calendar_saveEvent')).toHaveLength(3)
  })

  it.each([400, 401, 403, 429, 500])('HTTP %i 报错脱敏且不重发', async status => {
    const key = 'private-test-secret'
    const fetchFn = vi.fn(async () => new Response(key, { status }))
    const adapter = createDeepSeekAdapter({ getApiKey: () => key, fetchFn })
    await expect(adapter.complete(input)).rejects.toMatchObject({
      appError: { code: 'API_FAILED', message: expect.not.stringContaining(key) },
    })
    expect(fetchFn).toHaveBeenCalledOnce()
  })

  it('网络失败最多重试两次，成功后只产出一组调用', async () => {
    const fetchFn = vi.fn(async () => Response.json({ choices: [{ message: { content: dsml } }] }))
      .mockRejectedValueOnce(new Error('fetch failed')).mockRejectedValueOnce(new Error('ECONNRESET'))
    const result = await createDeepSeekAdapter({ getApiKey: () => 'test', fetchFn, log: vi.fn() }).complete(input)
    expect(result.toolCalls).toHaveLength(1)
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })
})
