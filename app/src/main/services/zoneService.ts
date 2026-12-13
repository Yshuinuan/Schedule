import { randomUUID } from 'node:crypto'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, ZoneDto, ZoneInput } from '../../shared/api'
import { withImmediateTransaction } from '../db/connection'
import { ensureBoardRow } from '../db/repositories/boardRepository'
import {
  deleteZonesForDay,
  insertZone,
  listZones,
} from '../db/repositories/zoneRepository'
import type { Clock } from './clock'
import { normalizeZoneInput } from './zoneGeometry'

/**
 * 分区服务（D1）：
 * - `list`：某日分区（zOrder,id 升序）；分区按日独立；
 * - `replaceDay`：**整天整体替换**（空数组=清空）：同事务删旧行 + 按传入顺序插新行，
 *   **全部重新生成 id**、`zOrder=index`；坐标夹紧在板内。
 */

export interface ZoneService {
  list(input: { day: Day }): ZoneDto[]
  replaceDay(input: { day: Day; zones: ZoneInput[] }): ZoneDto[]
}

export interface ZoneServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
}

export function createZoneService({ db, clock }: ZoneServiceDeps): ZoneService {
  return {
    list(input) {
      return listZones(db, input.day)
    },

    replaceDay(input) {
      // 先校验/夹紧全部入参，再进入写事务（非法入参不开启事务）。
      const zones = input.zones.map(normalizeZoneInput)
      return withImmediateTransaction(db, () => {
        // zone.day 外键指向 board：确保白板行存在（幂等；若这次恰好首次建板则插入）。
        ensureBoardRow(db, input.day, clock.now().toISOString())
        deleteZonesForDay(db, input.day)
        const created: ZoneDto[] = zones.map((zone, index) => ({
          id: randomUUID(),
          day: input.day,
          ...zone,
          zOrder: index,
        }))
        for (const zone of created) insertZone(db, zone)
        return created
      })
    },
  }
}
