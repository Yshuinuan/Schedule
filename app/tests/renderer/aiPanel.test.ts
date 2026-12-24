import { describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

import AiPanel from '../../src/renderer/components/AiPanel.vue'
import { BoardDataError } from '../../src/renderer/data/errors'
import { useAiStore } from '../../src/renderer/stores/ai'
import type { AiSendResult } from '../../src/shared/api'
import {
  FakeAiSource,
  makeAiPlan,
  makeAiState,
  makeAiStep,
  makeChatMessage,
  makeDailyBrief,
  makeMemory,
  makeMemoryCandidate,
} from './testDoubles'

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function mountPanel(source: FakeAiSource): Promise<VueWrapper> {
  setActivePinia(createPinia())
  const wrapper = mount(AiPanel, {
    props: { source, initiallyOpen: true },
  })
  await flush()
  return wrapper
}

describe('AiPanel：面板骨架与消息', () => {
  it('打开时加载 state/brief/keyStatus；显示简报与按 seq 排序的消息', async () => {
    const source = new FakeAiSource()
    source.stateResult = makeAiState({
      messages: [
        makeChatMessage({ id: 'm2', seq: 2, role: 'user', body: '你好' }),
        makeChatMessage({ id: 'm1', seq: 1, role: 'assistant', body: '在的' }),
      ],
    })
    const wrapper = await mountPanel(source)
    expect(wrapper.find('[data-ai-panel]').exists()).toBe(true)
    expect(source.calls.state).toBe(1)
    expect(source.calls.brief).toBe(1)
    expect(source.calls.keyStatus).toBe(1)
    expect(wrapper.find('[data-ai-brief]').text()).toContain('今天先完成复习')
    const messages = wrapper.findAll('[data-ai-message]')
    expect(messages.map((message) => message.attributes('data-message-id'))).toEqual(['m1', 'm2'])
    expect(messages[0]?.attributes('data-message-role')).toBe('assistant')
    expect(messages[1]?.attributes('data-message-role')).toBe('user')
    wrapper.unmount()
  })

  it('系统事实标记：纯文字显示「未执行任何操作」并去掉正文前缀；查询显示「仅查询，未修改数据」', async () => {
    const source = new FakeAiSource()
    source.stateResult = makeAiState({
      messages: [
        makeChatMessage({ id: 'a1', seq: 1, role: 'assistant', actions: 'none', body: '未执行任何操作：好的，晚安。' }),
        makeChatMessage({ id: 'a2', seq: 2, role: 'assistant', actions: 'query', body: '板上有一张卡。' }),
      ],
    })
    const wrapper = await mountPanel(source)
    const a1 = wrapper.find('[data-ai-message][data-message-id="a1"]')
    expect(a1.attributes('data-message-actions')).toBe('none')
    expect(a1.find('[data-ai-fact]').text()).toBe('未执行任何操作')
    expect(a1.text()).toContain('好的，晚安。')
    expect(a1.text()).not.toContain('未执行任何操作：')
    const a2 = wrapper.find('[data-ai-message][data-message-id="a2"]')
    expect(a2.attributes('data-message-actions')).toBe('query')
    expect(a2.find('[data-ai-fact]').text()).toBe('仅查询，未修改数据')
    wrapper.unmount()
  })

  it('失败消息可重试；发送后显示等待占位', async () => {
    const source = new FakeAiSource()
    source.stateResult = makeAiState({
      messages: [
        makeChatMessage({ id: 'err-1', seq: 1, requestState: 'failed', body: '失败回复' }),
      ],
    })
    const wrapper = await mountPanel(source)
    await wrapper.find('[data-ai-retry-message]').trigger('click')
    await flush()
    expect(source.lastRetryMessageInput).toEqual({ messageId: 'err-1' })
    expect(wrapper.find('[data-ai-message][data-message-id="err-1"]').attributes('data-request-state')).toBe(
      'done',
    )

    const resolveHolder: Array<(value: AiSendResult) => void> = []
    source.sendImpl = () =>
      new Promise((resolve) => {
        resolveHolder.push(resolve)
      })
    await wrapper.find('[data-ai-input]').setValue('帮我看看今天')
    await wrapper.find('[data-ai-send]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-ai-pending]').text()).toContain('正在思考')
    expect((wrapper.find('[data-ai-input]').element as HTMLTextAreaElement).value).toBe('')
    resolveHolder[0]?.({
      userMessage: makeChatMessage({ id: 'u1', role: 'user', body: '帮我看看今天' }),
      replies: [makeChatMessage({ id: 'a1', role: 'assistant', body: '好的' })],
      plan: null,
    })
    await flush()
    expect(wrapper.find('[data-ai-pending]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('连续两张卡各自保留，点击较早的卡片只确认对应计划', async () => {
    const source = new FakeAiSource()
    const first = makeAiPlan({ id: 'first', messageId: 'a', steps: [makeAiStep({ id: 'one', ordinal: 0 })] })
    const second = makeAiPlan({ id: 'second', messageId: 'b', steps: [makeAiStep({ id: 'two', ordinal: 0 })] })
    source.stateResult = makeAiState({
      plans: [first, second], plan: second,
      messages: [makeChatMessage({ id: 'a', role: 'assistant', seq: 1 }), makeChatMessage({ id: 'b', role: 'assistant', seq: 2 })],
    })
    source.confirmImpl = async () => ({ ...first, state: 'done', steps: [{ ...first.steps[0], state: 'done' }] })
    const wrapper = await mountPanel(source)
    expect(wrapper.findAll('[data-ai-plan]')).toHaveLength(2)
    expect(wrapper.get('.ai-step__ordinal').text()).toBe('1')
    await wrapper.get('[data-plan-id="first"] [data-ai-plan-confirm]').trigger('click')
    await flush()
    expect(source.lastConfirmInput).toEqual({ planId: 'first', stepIds: ['one'] })
    expect(wrapper.get('[data-plan-id="first"] [data-ai-step-state]').text()).toBe('已完成')
    expect(wrapper.find('[data-plan-id="first"] [data-ai-plan-confirm]').exists()).toBe(false)
    expect(wrapper.get('[data-plan-id="second"] [data-ai-step-state]').text()).toBe('待确认')
    wrapper.unmount()
  })

  it('计划卡内嵌；STALE 显示重新预览且不自动写', async () => {
    const source = new FakeAiSource()
    const plan = makeAiPlan({
      messageId: 'assistant-plan',
      steps: [
        makeAiStep({
          id: 'step-1',
          tool: 'item.transition',
          argsPreview: '把『复习』标记完成',
          preview: {
            title: '复习',
            before: { status: 'pending' },
            after: { status: 'done' },
          },
        }),
      ],
    })
    source.stateResult = makeAiState({
      messages: [
        makeChatMessage({
          id: 'user-request',
          role: 'user',
          seq: 1,
          planId: plan.id,
          body: '标记完成',
        }),
        makeChatMessage({
          id: 'assistant-plan',
          role: 'assistant',
          seq: 2,
          planId: null,
          body: '需要你确认：',
        }),
      ],
      plan,
    })
    const wrapper = await mountPanel(source)
    expect(wrapper.findAll('[data-ai-plan]')).toHaveLength(1)
    expect(wrapper.find('[data-ai-step-change]').text()).toContain('待处理')
    await wrapper.find('[data-ai-plan-confirm]').trigger('click')
    await flush()
    expect(source.lastConfirmInput).toEqual({ planId: 'plan-1', stepIds: ['step-1'] })

    // 重新挂一个待确认计划：模拟“同一目标被外部改动后再确认”。
    source.stateResult = makeAiState({
      messages: source.stateResult.messages,
      plan,
    })
    await useAiStore().refreshState()
    await nextTick()
    source.confirmImpl = async () => {
      throw new BoardDataError({
        code: 'STALE_VERSION',
        message: '目标已被改动，请重新预览',
        retryable: false,
      })
    }
    await wrapper.find('[data-ai-plan-confirm]').trigger('click')
    await flush()
    expect(wrapper.find('[data-ai-plan-stale]').exists()).toBe(true)
    expect(wrapper.find('[data-ai-plan-stale]').text()).toContain('未执行任何写入')
    expect(source.calls.confirm).toBe(2)
    expect(source.calls.retryStep).toBe(0)
    wrapper.unmount()
  })

  it('简报失败：显示原因与重试；重试成功后就地展示', async () => {
    const source = new FakeAiSource()
    source.briefImpl = async () => {
      throw new BoardDataError({
        code: 'API_FAILED',
        message: '简报生成失败',
        retryable: true,
      })
    }
    const wrapper = await mountPanel(source)
    expect(wrapper.find('[data-ai-brief-failed]').text()).toContain('简报生成失败')
    source.briefImpl = null
    source.briefResult = makeDailyBrief({
      message: makeChatMessage({ id: 'brief-ok', body: '重试后的简报' }),
    })
    await wrapper.find('[data-ai-brief-retry]').trigger('click')
    await flush()
    expect(wrapper.find('[data-ai-brief]').text()).toContain('重试后的简报')
    wrapper.unmount()
  })

  it('简报消息同时出现在 state.messages 时只从顶部简报展示一次', async () => {
    const source = new FakeAiSource()
    const briefMessage = makeChatMessage({
      id: 'brief-message-1',
      seq: 1,
      body: '今天的简报正文',
    })
    source.briefResult = makeDailyBrief({ message: briefMessage })
    source.stateResult = makeAiState({
      messages: [
        briefMessage,
        makeChatMessage({ id: 'assistant-1', seq: 2, role: 'assistant', body: '普通回复' }),
      ],
    })
    const wrapper = await mountPanel(source)
    expect(wrapper.find('[data-ai-brief]').text()).toContain('今天的简报正文')
    const renderedMessages = wrapper.findAll('[data-ai-message]')
    expect(renderedMessages).toHaveLength(1)
    expect(renderedMessages[0]?.attributes('data-message-id')).toBe('assistant-1')
    expect(wrapper.text().match(/今天的简报正文/g)).toHaveLength(1)
    wrapper.unmount()
  })

  it('清空会话后只剩顶部简报（filter 掉被保留的简报消息）', async () => {
    const source = new FakeAiSource()
    const briefMessage = makeChatMessage({
      id: 'brief-message-2',
      seq: 1,
      body: '清空后仍保留的简报',
    })
    source.briefResult = makeDailyBrief({ message: briefMessage })
    source.stateResult = makeAiState({
      messages: [briefMessage, makeChatMessage({ id: 'user-1', seq: 2, role: 'user', body: '你好' })],
      memories: [makeMemory()],
    })
    // 模拟 p1t：clearSession 只保留被 daily_brief 引用的那条消息。
    source.clearSession = async () => {
      source.calls.clearSession += 1
      source.stateResult = { ...source.stateResult, messages: [briefMessage], plan: null }
    }
    const wrapper = await mountPanel(source)
    await wrapper.find('[data-ai-clear-session]').trigger('click')
    await wrapper.find('[data-ai-clear-confirm-button]').trigger('click')
    await flush()
    expect(wrapper.findAll('[data-ai-message]')).toHaveLength(0)
    expect(wrapper.find('[data-ai-brief]').text()).toContain('清空后仍保留的简报')
    expect(wrapper.find('[data-ai-memory-toggle]').text()).toContain('记忆 1')
    wrapper.unmount()
  })

  it('关闭/重新打开保留输入与会话', async () => {
    const source = new FakeAiSource()
    const wrapper = await mountPanel(source)
    await wrapper.find('[data-ai-input]').setValue('还没发送的草稿')
    await wrapper.find('[data-ai-close]').trigger('click')
    expect((wrapper.find('[data-ai-panel]').element as HTMLElement).style.display).toBe('none')
    await wrapper.find('[data-ai-entry]').trigger('click')
    expect((wrapper.find('[data-ai-input]').element as HTMLTextAreaElement).value).toBe('还没发送的草稿')
    wrapper.unmount()
  })
})

describe('AiPanel：Key 配置与清空会话', () => {
  it('未配置 Key：password 输入提交后立即清空，值不进 store/localStorage/日志', async () => {
    window.localStorage.clear()
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const consoleSpy = vi.spyOn(console, 'log')
    setActivePinia(createPinia())
    const store = useAiStore()
    const source = new FakeAiSource()
    source.keyStatusResult = { configured: false, model: null }
    const wrapper = mount(AiPanel, { props: { source, initiallyOpen: true } })
    await flush()
    expect(wrapper.find('[data-ai-key-status]').text()).toContain('未配置 API Key')
    await wrapper.find('[data-ai-key-config-toggle]').trigger('click')
    const secret = 'sk-very-secret-do-not-leak'
    await wrapper.find('[data-ai-key-input]').setValue(secret)
    await wrapper.find('[data-ai-key-form]').trigger('submit')
    await flush()
    expect(source.lastApiKeyInput).toEqual({ key: secret })
    // 成功后表单收起，Key 输入框已不存在（提交后立即丢弃明文）。
    expect(wrapper.find('[data-ai-key-input]').exists()).toBe(false)
    expect(JSON.stringify(store.$state)).not.toContain(secret)
    const storageDump = Object.keys(window.localStorage)
      .map((key) => `${key}=${window.localStorage.getItem(key) ?? ''}`)
      .join('|')
    expect(storageDump).not.toContain(secret)
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(JSON.stringify(consoleSpy.mock.calls)).not.toContain(secret)
    expect(wrapper.find('[data-ai-key-status]').text()).toContain('已配置')
    setItemSpy.mockRestore()
    consoleSpy.mockRestore()
    wrapper.unmount()
  })

  it('已配置只显示「已配置 · 模型名」+清除', async () => {
    const source = new FakeAiSource()
    const wrapper = await mountPanel(source)
    expect(wrapper.find('[data-ai-key-status]').text()).toBe('已配置 · deepseek-chat')
    await wrapper.find('[data-ai-key-clear]').trigger('click')
    await flush()
    expect(source.calls.clearApiKey).toBe(1)
    wrapper.unmount()
  })

  it('清空会话：二次确认文案正确；清空后简报/记忆仍在', async () => {
    const source = new FakeAiSource()
    source.stateResult = makeAiState({
      messages: [makeChatMessage()],
      plan: makeAiPlan(),
      memories: [makeMemory()],
    })
    source.briefResult = makeDailyBrief({
      message: makeChatMessage({ id: 'brief-x', body: '简报仍保留' }),
    })
    const wrapper = await mountPanel(source)
    await wrapper.find('[data-ai-clear-session]').trigger('click')
    const confirm = wrapper.find('[data-ai-clear-confirm]')
    expect(confirm.text()).toContain('只清当前会话与未确认操作')
    expect(confirm.text()).toContain('已执行的结果与长期记忆保留')
    await wrapper.find('[data-ai-clear-confirm-button]').trigger('click')
    await flush()
    expect(source.calls.clearSession).toBe(1)
    expect(wrapper.findAll('[data-ai-message]')).toHaveLength(0)
    expect(wrapper.find('[data-ai-brief]').text()).toContain('简报仍保留')
    expect(wrapper.find('[data-ai-memory-toggle]').text()).toContain('记忆 1')
    wrapper.unmount()
  })
})

describe('AiPanel：记忆区与候选', () => {
  it('记忆列表/新增/编辑/删除/清空（条数确认）', async () => {
    const source = new FakeAiSource()
    source.stateResult = makeAiState({ memories: [makeMemory({ id: 'm1', text: '旧记忆', topic: '生活' })] })
    const wrapper = await mountPanel(source)
    await wrapper.find('[data-ai-memory-toggle]').trigger('click')
    expect(wrapper.find('[data-ai-memory]').text()).toContain('旧记忆')
    expect(wrapper.find('[data-ai-memory]').text()).toContain('1 条')

    await wrapper.find('[data-ai-memory-add-text]').setValue('新记忆')
    await wrapper.find('[data-ai-memory-add-topic]').setValue('写作')
    await wrapper.find('[data-ai-memory-add]').trigger('click')
    await flush()
    expect(source.lastMemoryAddInput).toEqual({ text: '新记忆', topic: '写作' })
    expect(wrapper.find('[data-ai-memory]').text()).toContain('新记忆')

    const editButton = wrapper.findAll('[data-ai-memory-edit]')[1]
    await editButton?.trigger('click')
    await wrapper.find('[data-ai-memory-edit-text]').setValue('改过的记忆')
    await wrapper.find('[data-ai-memory-edit-save]').trigger('click')
    await flush()
    expect(source.lastMemoryUpdateInput).toMatchObject({ text: '改过的记忆' })
    expect(wrapper.find('[data-ai-memory]').text()).toContain('改过的记忆')

    await wrapper.findAll('[data-ai-memory-remove]')[0]?.trigger('click')
    await flush()
    expect(source.calls.memoryRemove).toBe(1)

    await wrapper.find('[data-ai-memory-clear]').trigger('click')
    const clearConfirm = wrapper.find('[data-ai-memory-clear-confirm]')
    expect(clearConfirm.text()).toContain('全部 1 条')
    await wrapper.find('[data-ai-memory-clear-confirm-button]').trigger('click')
    await flush()
    expect(source.calls.memoryClear).toBe(1)
    expect(wrapper.find('[data-ai-memory-empty]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('候选建议「记住 / 跳过」', async () => {
    const source = new FakeAiSource()
    source.stateResult = makeAiState({
      candidates: [makeMemoryCandidate({ id: 'c1', summary: '先做难事' })],
    })
    const wrapper = await mountPanel(source)
    expect(wrapper.find('[data-ai-suggestion]').text()).toContain('先做难事')
    await wrapper.find('[data-ai-suggestion-remember]').trigger('click')
    await flush()
    expect(source.lastCandidateInput).toEqual({ id: 'c1' })
    expect(wrapper.find('[data-ai-suggestion]').exists()).toBe(false)

    source.stateResult = makeAiState({
      candidates: [makeMemoryCandidate({ id: 'c2', summary: '晚上复盘' })],
    })
    await useAiStore().refreshState()
    await nextTick()
    await wrapper.find('[data-ai-suggestion-skip]').trigger('click')
    await flush()
    expect(source.calls.memorySkipCandidate).toBe(1)
    wrapper.unmount()
  })
})
