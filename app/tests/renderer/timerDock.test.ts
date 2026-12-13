import { describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

import TimerDock from '../../src/renderer/components/TimerDock.vue'
import { BoardDataError } from '../../src/renderer/data/errors'
import type { TimerDataSource } from '../../src/renderer/data/TimerDataSource'
import { playTimerChime } from '../../src/renderer/lib/chime'
import type { TimerSnapshotDto } from '../../src/shared/api'
import { makeTimerSnapshot } from './testDoubles'

vi.mock('../../src/renderer/lib/chime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/lib/chime')>()
  return { ...actual, playTimerChime: vi.fn() }
})

type Command = 'start' | 'pause' | 'resume' | 'stop' | 'skip'

/** 可手动 emit 事件、可注入命令失败/返回的快照替身。 */
class FakeTimerSource implements TimerDataSource {
  current: TimerSnapshotDto
  readonly listeners = new Set<(snapshot: TimerSnapshotDto) => void>()
  readonly calls = {
    get: 0,
    start: 0,
    pause: 0,
    resume: 0,
    stop: 0,
    skip: 0,
    setDurations: 0,
    setToggles: 0,
  }
  unsubscribeCalls = 0
  readonly rejections: Partial<Record<Command, Error>> = {}
  readonly commandPatches: Partial<Record<Command, Partial<TimerSnapshotDto>>> = {}
  lastDurationsInput: { focusMin: number; restMin: number } | null = null
  lastTogglesInput: { soundEnabled?: boolean; animationEnabled?: boolean } | null = null

  constructor(snapshot: TimerSnapshotDto = makeTimerSnapshot()) {
    this.current = snapshot
  }

  async get(): Promise<TimerSnapshotDto> {
    this.calls.get += 1
    return this.current
  }

  private respond(command: Command): TimerSnapshotDto {
    const rejection = this.rejections[command]
    if (rejection !== undefined) throw rejection
    const patch = this.commandPatches[command] ?? { state: 'running' as const }
    this.current = { ...this.current, ...patch, serverNowMs: performance.now() }
    return this.current
  }

  async start(): Promise<TimerSnapshotDto> {
    this.calls.start += 1
    return this.respond('start')
  }

  async pause(): Promise<TimerSnapshotDto> {
    this.calls.pause += 1
    return this.respond('pause')
  }

  async resume(): Promise<TimerSnapshotDto> {
    this.calls.resume += 1
    return this.respond('resume')
  }

  async stop(): Promise<TimerSnapshotDto> {
    this.calls.stop += 1
    return this.respond('stop')
  }

  async skip(): Promise<TimerSnapshotDto> {
    this.calls.skip += 1
    return this.respond('skip')
  }

  async setDurations(input: { focusMin: number; restMin: number }): Promise<TimerSnapshotDto> {
    this.calls.setDurations += 1
    this.lastDurationsInput = input
    this.current = {
      ...this.current,
      focusMin: input.focusMin,
      restMin: input.restMin,
      serverNowMs: performance.now(),
    }
    return this.current
  }

  async setToggles(input: {
    soundEnabled?: boolean
    animationEnabled?: boolean
  }): Promise<TimerSnapshotDto> {
    this.calls.setToggles += 1
    this.lastTogglesInput = input
    this.current = {
      ...this.current,
      ...(input.soundEnabled === undefined ? {} : { soundEnabled: input.soundEnabled }),
      ...(input.animationEnabled === undefined
        ? {}
        : { animationEnabled: input.animationEnabled }),
      serverNowMs: performance.now(),
    }
    return this.current
  }

  onChange(listener: (snapshot: TimerSnapshotDto) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      this.unsubscribeCalls += 1
    }
  }

  emit(snapshot: TimerSnapshotDto): void {
    this.current = snapshot
    for (const listener of this.listeners) listener(snapshot)
  }
}

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function mountTimer(
  source: FakeTimerSource,
  options: { initialVisibility?: 'stored' | 'shown' | 'hidden' } = {},
): Promise<VueWrapper> {
  const wrapper = mount(TimerDock, {
    props: { source, initialVisibility: options.initialVisibility ?? 'shown' },
  })
  await flush()
  return wrapper
}

async function expand(wrapper: VueWrapper): Promise<void> {
  await wrapper.find('[data-timer-caption]').trigger('mouseenter')
  vi.advanceTimersByTime(160)
  await nextTick()
}

describe('TimerDock：订阅、显隐与字幕', () => {
  it('挂载 get + onChange；卸载调用退订；默认隐藏，入口可显示', async () => {
    window.localStorage.clear()
    const source = new FakeTimerSource()
    const wrapper = mount(TimerDock, { props: { source } })
    await flush()
    expect(source.calls.get).toBe(1)
    expect(source.listeners.size).toBe(1)
    expect(wrapper.find('[data-timer-caption]').attributes('style')).toContain('display: none')
    expect(wrapper.find('[data-timer-entry]').attributes('aria-pressed')).toBe('false')

    await wrapper.find('[data-timer-entry]').trigger('click')
    expect(wrapper.find('[data-timer-caption]').attributes('style') ?? '').not.toContain(
      'display: none',
    )
    expect(wrapper.find('[data-timer-entry]').attributes('aria-pressed')).toBe('true')
    expect(window.localStorage.getItem('schedule.timerCaptionVisible')).toBe('1')

    await wrapper.find('[data-timer-entry]').trigger('click')
    expect(window.localStorage.getItem('schedule.timerCaptionVisible')).toBe('0')

    wrapper.unmount()
    expect(source.listeners.size).toBe(0)
    expect(source.unsubscribeCalls).toBe(1)
  })

  it('专注待开始显示 25:00，进度条始终存在；事件到达覆盖显示', async () => {
    const source = new FakeTimerSource()
    const wrapper = await mountTimer(source)
    expect(wrapper.find('[data-timer-clock]').text()).toBe('25:00')
    expect(wrapper.find('[data-timer-progress]').exists()).toBe(true)
    expect(wrapper.find('[data-timer-caption]').attributes('data-phase')).toBe('focus')
    expect(wrapper.find('[data-timer-breath]').exists()).toBe(false)

    source.emit(
      makeTimerSnapshot({
        phase: 'shortBreak',
        state: 'idle',
        durationMs: 5 * 60 * 1000,
        remainingMs: 5 * 60 * 1000,
        todayFocusMs: 18 * 60 * 1000,
      }),
    )
    await nextTick()
    expect(wrapper.find('[data-timer-clock]').text()).toBe('05:00')
    expect(wrapper.find('[data-timer-caption]').attributes('data-phase')).toBe('shortBreak')
    expect(wrapper.find('[data-timer-breath]').text()).toBe('Take a breath')
    wrapper.unmount()
  })

  it('运行中按 serverNowMs 本地插值（不自己累计/切阶段）', async () => {
    const source = new FakeTimerSource(
      makeTimerSnapshot({
        state: 'running',
        remainingMs: 125_000,
        serverNowMs: performance.now(),
      }),
    )
    const wrapper = await mountTimer(source)
    expect(wrapper.find('[data-timer-clock]').text()).toBe('02:05')
    expect(source.calls.start + source.calls.pause + source.calls.stop).toBe(0)
    wrapper.unmount()
  })
})

describe('TimerDock：按钮按 phase/state 可用', () => {
  const cases: Array<{
    phase: 'focus' | 'shortBreak'
    state: 'idle' | 'running' | 'paused'
    primary: string
    end: boolean
    skip: boolean
  }> = [
    { phase: 'focus', state: 'idle', primary: '开始', end: false, skip: false },
    { phase: 'focus', state: 'running', primary: '暂停', end: true, skip: false },
    { phase: 'focus', state: 'paused', primary: '继续', end: true, skip: false },
    { phase: 'shortBreak', state: 'idle', primary: '开始', end: false, skip: true },
    { phase: 'shortBreak', state: 'running', primary: '暂停', end: false, skip: true },
    { phase: 'shortBreak', state: 'paused', primary: '继续', end: false, skip: true },
  ]

  for (const testCase of cases) {
    it(`${testCase.phase}/${testCase.state}：${testCase.primary}${testCase.end ? ' + 提前结束' : ''}${testCase.skip ? ' + 跳过' : ''}`, async () => {
      const source = new FakeTimerSource(
        makeTimerSnapshot({ phase: testCase.phase, state: testCase.state }),
      )
      const wrapper = await mountTimer(source)
      expect(wrapper.find('[data-timer-primary]').text()).toBe(testCase.primary)
      expect(wrapper.find('[data-timer-end]').exists()).toBe(testCase.end)
      expect(wrapper.find('[data-timer-skip]').exists()).toBe(testCase.skip)
      wrapper.unmount()
    })
  }
})

describe('TimerDock：悬停展开/收起计时', () => {
  it('进入 160ms 展开；离开 300ms 收起；延迟内移回保持', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = await mountTimer(new FakeTimerSource())
      const caption = wrapper.find('[data-timer-caption]')
      expect(caption.attributes('data-expanded')).toBe('false')

      await caption.trigger('mouseenter')
      vi.advanceTimersByTime(159)
      await nextTick()
      expect(caption.attributes('data-expanded')).toBe('false')
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(caption.attributes('data-expanded')).toBe('true')

      await caption.trigger('mouseleave')
      vi.advanceTimersByTime(299)
      await nextTick()
      expect(caption.attributes('data-expanded')).toBe('true')
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(caption.attributes('data-expanded')).toBe('false')

      // 离开 200ms 后移回：取消收起，保持展开。
      await caption.trigger('mouseenter')
      vi.advanceTimersByTime(160)
      await caption.trigger('mouseleave')
      vi.advanceTimersByTime(200)
      await caption.trigger('mouseenter')
      vi.advanceTimersByTime(200)
      await nextTick()
      expect(caption.attributes('data-expanded')).toBe('true')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('TimerDock：时长设置面板', () => {
  it('说明下次生效；越界就地提示且保留上次有效值；保存走 setDurations', async () => {
    vi.useFakeTimers()
    try {
      const source = new FakeTimerSource()
      const wrapper = await mountTimer(source)
      await expand(wrapper)
      await wrapper.find('[data-timer-settings-toggle]').trigger('click')
      expect(wrapper.find('[data-timer-settings]').exists()).toBe(true)
      expect(wrapper.find('[data-timer-durations-note]').text()).toContain('下一次开始生效')
      expect((wrapper.find('[data-timer-focus-input]').element as HTMLInputElement).value).toBe('25')
      expect((wrapper.find('[data-timer-rest-input]').element as HTMLInputElement).value).toBe('5')

      await wrapper.find('[data-timer-focus-input]').setValue('0')
      expect(wrapper.find('[data-timer-settings-error]').text()).toContain('1–180')
      expect(wrapper.find('[data-timer-settings-save]').attributes('disabled')).toBeDefined()

      await wrapper.find('[data-timer-focus-input]').setValue('181')
      expect(wrapper.find('[data-timer-settings-error]').text()).toContain('1–180')
      expect(wrapper.find('[data-timer-settings-save]').attributes('disabled')).toBeDefined()

      await wrapper.find('[data-timer-focus-input]').setValue('45')
      await wrapper.find('[data-timer-rest-input]').setValue('0')
      expect(wrapper.find('[data-timer-settings-error]').text()).toContain('1–60')
      await wrapper.find('[data-timer-rest-input]').setValue('10')
      expect(wrapper.find('[data-timer-settings-error]').exists()).toBe(false)
      expect(wrapper.find('[data-timer-settings-save]').attributes('disabled')).toBeUndefined()

      await wrapper.find('[data-timer-settings-save]').trigger('click')
      await flush()
      expect(source.lastDurationsInput).toEqual({ focusMin: 45, restMin: 10 })
      expect(wrapper.find('[data-timer-settings]').exists()).toBe(false)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('加减按钮在边界禁用', async () => {
    vi.useFakeTimers()
    try {
      const source = new FakeTimerSource()
      const wrapper = await mountTimer(source)
      await expand(wrapper)
      await wrapper.find('[data-timer-settings-toggle]').trigger('click')
      await wrapper.find('[data-timer-focus-minus]').trigger('click')
      expect((wrapper.find('[data-timer-focus-input]').element as HTMLInputElement).value).toBe('24')
      await wrapper.find('[data-timer-focus-input]').setValue('1')
      expect(wrapper.find('[data-timer-focus-minus]').attributes('disabled')).toBeDefined()
      await wrapper.find('[data-timer-focus-input]').setValue('180')
      expect(wrapper.find('[data-timer-focus-plus]').attributes('disabled')).toBeDefined()
      await wrapper.find('[data-timer-rest-input]').setValue('60')
      expect(wrapper.find('[data-timer-rest-plus]').attributes('disabled')).toBeDefined()
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('TimerDock：自然到时反馈 vs 手动结束', () => {
  it('自然到时：弹跳 + 提示音（开关开启）', async () => {
    vi.useFakeTimers()
    try {
      const chime = vi.mocked(playTimerChime)
      chime.mockClear()
      const source = new FakeTimerSource(makeTimerSnapshot({ state: 'running' }))
      const wrapper = await mountTimer(source)
      source.emit(
        makeTimerSnapshot({
          phase: 'shortBreak',
          state: 'idle',
          durationMs: 5 * 60 * 1000,
          remainingMs: 5 * 60 * 1000,
          animationEnabled: true,
          soundEnabled: true,
        }),
      )
      await nextTick()
      expect(wrapper.find('[data-timer-caption]').classes()).toContain('is-bouncing')
      expect(chime).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(520)
      await nextTick()
      expect(wrapper.find('[data-timer-caption]').classes()).not.toContain('is-bouncing')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('手动提前结束：不弹跳、不响', async () => {
    vi.useFakeTimers()
    try {
      const chime = vi.mocked(playTimerChime)
      chime.mockClear()
      const source = new FakeTimerSource(makeTimerSnapshot({ state: 'running' }))
      source.commandPatches.stop = {
        phase: 'focus',
        state: 'idle',
        remainingMs: 25 * 60 * 1000,
      }
      const wrapper = await mountTimer(source)
      await wrapper.find('[data-timer-end]').trigger('click')
      await flush()
      expect(source.calls.stop).toBe(1)
      expect(wrapper.find('[data-timer-caption]').classes()).not.toContain('is-bouncing')
      expect(chime).not.toHaveBeenCalled()
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('短休息手动跳过：不弹跳、不响', async () => {
    vi.useFakeTimers()
    try {
      const chime = vi.mocked(playTimerChime)
      chime.mockClear()
      const source = new FakeTimerSource(
        makeTimerSnapshot({ phase: 'shortBreak', state: 'running' }),
      )
      source.commandPatches.skip = {
        phase: 'focus',
        state: 'idle',
        remainingMs: 25 * 60 * 1000,
      }
      const wrapper = await mountTimer(source)
      await wrapper.find('[data-timer-skip]').trigger('click')
      await flush()
      expect(source.calls.skip).toBe(1)
      expect(wrapper.find('[data-timer-caption]').classes()).not.toContain('is-bouncing')
      expect(chime).not.toHaveBeenCalled()
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('自然到时但动画/声音关闭：两项都不触发', async () => {
    const chime = vi.mocked(playTimerChime)
    chime.mockClear()
    const source = new FakeTimerSource(makeTimerSnapshot({ state: 'running' }))
    const wrapper = await mountTimer(source)
    source.emit(
      makeTimerSnapshot({
        phase: 'shortBreak',
        state: 'idle',
        animationEnabled: false,
        soundEnabled: false,
      }),
    )
    await nextTick()
    expect(wrapper.find('[data-timer-caption]').classes()).not.toContain('is-bouncing')
    expect(chime).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('TimerDock：命令错误与开关', () => {
  it('INVALID_INPUT：就地提示并重拉快照', async () => {
    const source = new FakeTimerSource(makeTimerSnapshot({ state: 'running' }))
    source.rejections.pause = new BoardDataError({
      code: 'INVALID_INPUT',
      message: '当前状态不能暂停',
      retryable: false,
    })
    const wrapper = await mountTimer(source)
    await wrapper.find('[data-timer-primary]').trigger('click')
    await flush()
    expect(wrapper.find('[data-timer-error]').text()).toBe('当前状态不能暂停')
    expect(source.calls.get).toBe(2)
    wrapper.unmount()
  })

  it('声音/动画开关各自调用 setToggles 并更新文案', async () => {
    vi.useFakeTimers()
    try {
      const source = new FakeTimerSource()
      const wrapper = await mountTimer(source)
      await expand(wrapper)
      await wrapper.find('[data-timer-sound]').trigger('click')
      await flush()
      expect(source.lastTogglesInput).toEqual({ soundEnabled: false })
      expect(wrapper.find('[data-timer-sound]').text()).toContain('声音 关')
      await wrapper.find('[data-timer-animation]').trigger('click')
      await flush()
      expect(source.lastTogglesInput).toEqual({ animationEnabled: false })
      expect(wrapper.find('[data-timer-animation]').text()).toContain('动画 关')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
