import { CHANNELS } from '../../../shared/channels'
import type { SchedulingService } from '../../services/schedulingService'
import { registerHandler } from '../router'
import { deleteBlockSchema, saveBlockSchema } from './inputSchemas'

/** `block.*` 通道：弹性时间块保存（含重叠上报）与删除。 */
export function registerBlockHandlers(schedulingService: SchedulingService): void {
  registerHandler(CHANNELS.block.save, saveBlockSchema, (input) =>
    schedulingService.save(input),
  )
  registerHandler(CHANNELS.block.delete, deleteBlockSchema, (input) =>
    schedulingService.delete(input),
  )
}
