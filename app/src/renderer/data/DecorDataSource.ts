/** 装饰数据源接口（D2）：只读写装饰清单，不碰资源库列表。 */
import type { Day, DecorEntryDto, DecorInput, PickedImageDto } from '../../shared/api'

export interface DecorDataSource {
  /** 该日生效的装饰（跨日期共享，读 effective_day<=day 最近一版）。 */
  list(day: Day): Promise<DecorEntryDto[]>
  /** 主进程弹图片选择器并复制进 assets；不建 resource 行。 */
  pickImage(): Promise<PickedImageDto>
  /** 只有「今天」可以写整版清单。 */
  saveToday(entries: DecorInput[]): Promise<DecorEntryDto[]>
}
