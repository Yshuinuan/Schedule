import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { CreatePlainNoteInput, Day, ItemDto } from '../../shared/api'
import { withImmediateTransaction } from '../db/connection'
import {
  findItemById,
  insertPlainNote,
  listTrayItems,
  nextTrayOrder,
} from '../db/repositories/itemRepository'
import type { Clock } from './clock'

/**
 * 事项领域服务（阶段 1 只含普通便签的创建与便签框读取）。
 *
 * - 写命令在 `BEGIN IMMEDIATE` 短事务内完成，提交后才返回；
 * - snake_case ↔ camelCase 只在仓储边界映射；
 * - 今天从注入的 Clock 读取，测试可控制日界。
 */

/** 事项服务对外接口（IPC handler 与后续 AI 工具共用）。 */
export interface ItemService {
  /** 创建普通便签：kind=plain、origin_day=今天、tray_order 排到框末、单事务提交。 */
  createPlainNote(input: CreatePlainNoteInput): ItemDto
  /** 便签框：按 tray_order,id 排序；排除该日已有白板卡的事项与便签本。 */
  listTray(day: Day): ItemDto[]
}

export interface ItemServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createItemService({ db, clock }: ItemServiceDeps): ItemService {
  return {
    createPlainNote(input) {
      return withImmediateTransaction(db, () => {
        const id = randomUUID()
        insertPlainNote(db, {
          id,
          bodyMd: input.bodyMd,
          originDay: clock.today(),
          trayOrder: nextTrayOrder(db),
        })
        const created = findItemById(db, id)
        if (created === null) {
          throw new Error('创建普通便签后未能读回，数据库状态异常')
        }
        return created
      })
    },

    listTray(day) {
      return listTrayItems(db, day)
    },
  }
}
