/** 日历页数据源接口（D-005：页面/store 只依赖接口，不出现 IPC / window.api）。 */
import type {
  CalendarRangeDto,
  CreateEventSeriesInput,
  Day,
  FixedEventDto,
  SaveBlockInput,
  SaveBlockResult,
  SaveEventInput,
  SchedulableItemDto,
  SeriesDto,
} from '../../shared/api'

export interface CalendarDataSource {
  /** 区间查询：`startDay`/`endDay` **两端都含**（调用方传闭区间，不得再减一天）。 */
  range(input: { startDay: Day; endDay: Day }): Promise<CalendarRangeDto>
  /** 全库未归档可排期候选（task/child/repeat，不受“今天板”限制）。 */
  candidates(): Promise<SchedulableItemDto[]>
  /** 新建（无 id）或修改（id + expectedVersion）。 */
  saveEvent(input: SaveEventInput): Promise<FixedEventDto>
  /** 删除单次日程（版本不符 → STALE_VERSION）。 */
  deleteEvent(input: { id: string; expectedVersion: number }): Promise<void>
  /** 新建重复日程（时刻制，同日，不支持跨午夜）。 */
  createEventSeries(input: CreateEventSeriesInput): Promise<SeriesDto>
  /** 跳过重复日程的某一次（series.skip，沿用既有命令）。 */
  skipEventOccurrence(input: { seriesId: string; originDay: Day }): Promise<void>
  /** 保存弹性块（新建/修改）：冲突不阻止保存，`overlaps` 只用于提示。 */
  saveBlock(input: SaveBlockInput): Promise<SaveBlockResult>
  /** 删除弹性块（只删块，不动任务）。 */
  deleteBlock(input: { id: string; expectedVersion: number }): Promise<void>
}
