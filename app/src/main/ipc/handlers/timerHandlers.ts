import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import { getTimerService } from '../../services/timerInstance'
import { registerHandler } from '../router'
import { timerDurationsSchema, timerTogglesSchema } from './inputSchemas'

/** `timer.*` 通道：番茄钟 8 条命令（计时真源在主进程；快照推送给渲染器）。 */
export function registerTimerHandlers(): void {
  registerHandler(CHANNELS.timer.get, z.void(), () => getTimerService().get())
  registerHandler(CHANNELS.timer.start, z.void(), () => getTimerService().start())
  registerHandler(CHANNELS.timer.pause, z.void(), () => getTimerService().pause())
  registerHandler(CHANNELS.timer.resume, z.void(), () => getTimerService().resume())
  registerHandler(CHANNELS.timer.stop, z.void(), () => getTimerService().stop())
  registerHandler(CHANNELS.timer.skip, z.void(), () => getTimerService().skip())
  registerHandler(CHANNELS.timer.setDurations, timerDurationsSchema, (input) =>
    getTimerService().setDurations(input),
  )
  registerHandler(CHANNELS.timer.setToggles, timerTogglesSchema, (input) =>
    getTimerService().setToggles(input),
  )
}
