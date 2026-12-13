import { describe, expect, it } from 'vitest'

import { createIpcTimerDataSource } from '../../src/renderer/data/timerIpcDataSource'
import { createMemoryTimerDataSource } from '../../src/renderer/data/timerMemoryDataSource'
import type {
  TimerListener,
  TimerSnapshotDto,
  WindowApi,
} from '../../src/shared/api'
import { makeMockApi, makeTimerSnapshot, ok } from './testDoubles'

function makeWindowApi() {
  const { api, calls, state } = makeMockApi()
  const listeners = new Set<TimerListener>()
  const unsubscribed = { count: 0 }
  const windowApi = {
    ...api,
    timer: {
      ...api.timer,
      onChange(listener: TimerListener): () => void {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
          unsubscribed.count += 1
        }
      },
    },
  } as unknown as WindowApi
  return {
    windowApi,
    api,
    calls,
    state,
    listeners,
    unsubscribed,
    emit(snapshot: TimerSnapshotDto) {
      for (const listener of listeners) listener(snapshot)
    },
  }
}

describe('timerIpcDataSource：命令解包与事件锚点本地化', () => {
  it('get/命令解包；serverNowMs 换成渲染器 performance.now 锚点，不丢剩余量', async () => {
    const harness = makeWindowApi()
    harness.windowApi.timer.get = async () =>
      ok(makeTimerSnapshot({ remainingMs: 1234, serverNowMs: 5 }))
    harness.windowApi.timer.pause = async () =>
      ok(makeTimerSnapshot({ state: 'paused', remainingMs: 900, serverNowMs: 5 }))
    const source = createIpcTimerDataSource(harness.windowApi)

    const initial = await source.get()
    expect(initial.remainingMs).toBe(1234)
    expect(initial.serverNowMs).toBeGreaterThan(1_000)
    expect(Math.abs(initial.serverNowMs - performance.now())).toBeLessThan(1_000)

    const paused = await source.pause()
    expect(paused.state).toBe('paused')
    expect(paused.remainingMs).toBe(900)
    expect(Math.abs(paused.serverNowMs - performance.now())).toBeLessThan(1_000)
  })

  it('setDurations/setToggles 入参透传（未覆盖的 mock 命令）', async () => {
    const harness = makeWindowApi()
    const source = createIpcTimerDataSource(harness.windowApi)
    const snapshot = await source.setDurations({ focusMin: 45, restMin: 10 })
    expect(harness.state.lastTimerDurationsInput).toEqual({ focusMin: 45, restMin: 10 })
    expect(snapshot.focusMin).toBe(45)
    const toggled = await source.setToggles({ soundEnabled: false })
    expect(harness.state.lastTimerTogglesInput).toEqual({ soundEnabled: false })
    expect(toggled.soundEnabled).toBe(false)
  })

  it('onChange 订阅/退订；事件快照同样本地化锚点', () => {
    const harness = makeWindowApi()
    const source = createIpcTimerDataSource(harness.windowApi)
    const received: TimerSnapshotDto[] = []
    const unsubscribe = source.onChange((snapshot) => received.push(snapshot))
    expect(harness.listeners.size).toBe(1)

    harness.emit(makeTimerSnapshot({ remainingMs: 4321, serverNowMs: 7 }))
    expect(received).toHaveLength(1)
    expect(received[0]?.remainingMs).toBe(4321)
    expect(Math.abs((received[0]?.serverNowMs ?? 0) - performance.now())).toBeLessThan(1_000)

    unsubscribe()
    expect(harness.listeners.size).toBe(0)
    expect(harness.unsubscribed.count).toBe(1)
  })
})

describe('timerMemoryDataSource：浏览器/测试兜底', () => {
  it('默认专注待开始；命令更新快照并单播给订阅者；退订后不再收到', async () => {
    const source = createMemoryTimerDataSource()
    const received: TimerSnapshotDto[] = []
    const unsubscribe = source.onChange((snapshot) => received.push(snapshot))

    const initial = await source.get()
    expect(initial.phase).toBe('focus')
    expect(initial.state).toBe('idle')
    expect(initial.focusMin).toBe(25)

    const running = await source.start()
    expect(running.state).toBe('running')
    expect(running.durationMs).toBe(25 * 60 * 1000)
    expect(received).toHaveLength(1)

    const paused = await source.pause()
    expect(paused.state).toBe('paused')
    const resumed = await source.resume()
    expect(resumed.state).toBe('running')
    const stopped = await source.stop()
    expect(stopped.state).toBe('idle')
    expect(stopped.phase).toBe('focus')

    await source.setDurations({ focusMin: 45, restMin: 10 })
    const toggled = await source.setToggles({ soundEnabled: false, animationEnabled: false })
    expect(toggled.soundEnabled).toBe(false)
    expect(toggled.animationEnabled).toBe(false)

    unsubscribe()
    const countBefore = received.length
    await source.setToggles({ soundEnabled: true })
    expect(received).toHaveLength(countBefore)
  })
})
