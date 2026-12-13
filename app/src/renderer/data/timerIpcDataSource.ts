/**
 * 番茄钟数据源的 IPC 实现。
 *
 * `serverNowMs` 是主进程单调时钟；跨进程的 `performance.now()` 不同源，不能直接相减。
 * 这里在收到快照时把锚点换成本进程 `performance.now()`（剩余量原样保留），
 * 组件再按任务书公式用 `performance.now()` 做本地插值——渲染器不跑计时。
 */
import type { TimerSnapshotDto, WindowApi } from '../../shared/api'
import { unwrapResult } from './ipcDataSource'
import type { TimerDataSource } from './TimerDataSource'

function localize(snapshot: TimerSnapshotDto): TimerSnapshotDto {
  return { ...snapshot, serverNowMs: performance.now() }
}

export function createIpcTimerDataSource(api: WindowApi): TimerDataSource {
  return {
    async get(): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.get()))
    },
    async start(): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.start()))
    },
    async pause(): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.pause()))
    },
    async resume(): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.resume()))
    },
    async stop(): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.stop()))
    },
    async skip(): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.skip()))
    },
    async setDurations(input): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.setDurations(input)))
    },
    async setToggles(input): Promise<TimerSnapshotDto> {
      return localize(unwrapResult(await api.timer.setToggles(input)))
    },
    onChange(listener): () => void {
      return api.timer.onChange((snapshot) => listener(localize(snapshot)))
    },
  }
}
