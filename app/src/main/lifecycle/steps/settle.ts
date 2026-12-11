import { withImmediateTransaction, getCurrentDatabase } from '../../db/connection'
import { createSystemClock } from '../../services/clock'
import { settleOverdueBoards } from '../../services/settleService'
import type { LifecycleStep } from './index'

/**
 * 启动步骤：跨日整理（覆盖「整天没打开白板」的情况）。
 *
 * 打开数据库后执行一次：把 `day < 今天 AND closed_at IS NULL` 的板的未完成独立任务
 * 放回便签框（带来源日）、子任务回本、普通便签/重复实例留板，并标记每板只整理一次。
 * 幂等：没有待整理旧板时不做任何写。
 */

export const SETTLE_STEP_NAME = 'settle-overdue-boards'

export interface SettleStepOptions {
  readonly log?: (message: string) => void
}

export function createSettleStep(options: SettleStepOptions = {}): LifecycleStep {
  const log = options.log ?? ((message: string) => console.log(`[settle] ${message}`))
  return {
    name: SETTLE_STEP_NAME,
    run: () => {
      const { db } = getCurrentDatabase()
      const clock = createSystemClock()
      const result = withImmediateTransaction(db, () => settleOverdueBoards(db, clock))
      if (result.closedBoardDays.length === 0) {
        log('没有需要整理的旧白板')
        return
      }
      log(
        `已整理 ${result.closedBoardDays.length} 天（${result.closedBoardDays.join(', ')}）：` +
          `回框 ${result.returnedItemIds.length} 项、子任务回本 ${result.returnedChildItemIds.length} 项`,
      )
    },
  }
}
