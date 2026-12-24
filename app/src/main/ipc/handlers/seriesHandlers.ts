import { CHANNELS } from '../../../shared/channels'
import type { SeriesService } from '../../services/seriesService'
import { registerHandler } from '../router'
import { createEventSeriesSchema, createRepeatSchema, seriesSkipSchema, updateTaskRuleSchema } from './inputSchemas'

/** `series.*` 通道：重复任务/重复日程规则与「跳过这一次」。 */
export function registerSeriesHandlers(seriesService: SeriesService): void {
  registerHandler(CHANNELS.series.create, createRepeatSchema, (input) =>
    seriesService.create(input),
  )
  registerHandler(CHANNELS.series.createEvent, createEventSeriesSchema, (input) =>
    seriesService.createEvent(input),
  )
  registerHandler(CHANNELS.series.updateTaskRule, updateTaskRuleSchema, input => seriesService.updateTaskRule(input))
  registerHandler(CHANNELS.series.skip, seriesSkipSchema, (input) => seriesService.skip(input))
}
