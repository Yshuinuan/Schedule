import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { DecorService } from '../../services/decorService'
import { registerHandler } from '../router'
import { decorListSchema, decorSaveTodaySchema } from './inputSchemas'

/** `decor.*` 通道：装饰读取、选图（asset 去重但不进资源库）、写今天整版。 */
export function registerDecorHandlers(decorService: DecorService): void {
  registerHandler(CHANNELS.decor.list, decorListSchema, (input) => decorService.list(input))
  registerHandler(CHANNELS.decor.pickImage, z.void(), () => decorService.pickImage())
  registerHandler(CHANNELS.decor.saveToday, decorSaveTodaySchema, (input) =>
    decorService.saveToday(input),
  )
}
