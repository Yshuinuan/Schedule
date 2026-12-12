/** 日历页数据源接口（D-005：页面/store 只依赖接口，不出现 IPC / window.api）。 */
import type { CalendarRangeDto, Day, FixedEventDto, SaveEventInput } from '../../shared/api'

export interface CalendarDataSource {
  /** 区间查询：`startDay`/`endDay` **两端都含**（调用方传闭区间，不得再减一天）。 */
  range(input: { startDay: Day; endDay: Day }): Promise<CalendarRangeDto>
  /** 新建（无 id）或修改（id + expectedVersion）。 */
  saveEvent(input: SaveEventInput): Promise<FixedEventDto>
  /** 删除单次日程（版本不符 → STALE_VERSION）。 */
  deleteEvent(input: { id: string; expectedVersion: number }): Promise<void>
}
