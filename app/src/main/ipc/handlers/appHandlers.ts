import { z } from 'zod'

import { CHANNELS } from '../../../shared/channels'
import type { Clock } from '../../services/clock'
import { registerHandler } from '../router'

/** `app.*` 通道：宿主级只读能力。 */
export function registerAppHandlers(clock: Clock): void {
  // 替换 P0 的 NOT_IMPLEMENTED 桩：本地日期由注入时钟给出，禁止 renderer 自带时区偏移。
  registerHandler(CHANNELS.app.today, z.void(), () => clock.today())
}
