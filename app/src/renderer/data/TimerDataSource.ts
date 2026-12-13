/** 番茄钟数据源端口（渲染器只显示/发命令；计时真源在主进程）。 */
import type {
  TimerDurationsInput,
  TimerListener,
  TimerSnapshotDto,
  TimerTogglesInput,
} from '../../shared/api'

export interface TimerDataSource {
  get(): Promise<TimerSnapshotDto>
  start(): Promise<TimerSnapshotDto>
  pause(): Promise<TimerSnapshotDto>
  resume(): Promise<TimerSnapshotDto>
  stop(): Promise<TimerSnapshotDto>
  skip(): Promise<TimerSnapshotDto>
  setDurations(input: TimerDurationsInput): Promise<TimerSnapshotDto>
  setToggles(input: TimerTogglesInput): Promise<TimerSnapshotDto>
  /** 单向事件订阅；返回退订函数，组件卸载必须调用。 */
  onChange(listener: TimerListener): () => void
}
