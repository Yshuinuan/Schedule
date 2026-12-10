import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createBoardService } from '../../../src/main/services/boardService'
import { createItemService } from '../../../src/main/services/itemService'
import { createTempDatabase, TEST_DAY, type TempDatabase } from '../helpers/database'

/**
 * EXPLAIN QUERY PLAN：交付检查要求确认日期读与反查查询用上索引。
 * 用真实迁移后的临时库 + 少量数据行，断言规划器命中指定索引。
 */

let temp: TempDatabase

beforeEach(async () => {
  temp = await createTempDatabase()
})

afterEach(() => {
  temp.cleanup()
})

function planDetails(sql: string, ...params: unknown[]): string {
  const rows = temp.db.prepare(sql).all(...params) as Array<{ detail: string }>
  return rows.map((row) => row.detail).join('\n')
}

describe('查询计划命中索引', () => {
  it('board_card(board_day, z_order)：按日读白板使用索引，无临时排序树', () => {
    const items = createItemService({ db: temp.db, clock: temp.clock })
    const boards = createBoardService({ db: temp.db, clock: temp.clock })
    for (let index = 0; index < 3; index += 1) {
      const note = items.createPlainNote({ bodyMd: `卡片 ${index}` })
      boards.place({
        day: TEST_DAY,
        itemId: note.id,
        x: 0.1 + index * 0.1,
        y: 0.1,
        w: 0.2,
        h: 0.2,
      })
    }

    const plan = planDetails(
      'EXPLAIN QUERY PLAN SELECT id FROM board_card WHERE board_day = ? ORDER BY z_order ASC',
      TEST_DAY,
    )
    expect(plan).toContain('idx_board_card_board_day_z_order')
    expect(plan).not.toContain('TEMP B-TREE')
  })

  it('item(due_day)：截止投影按日期检索使用索引', () => {
    const plan = planDetails(
      'EXPLAIN QUERY PLAN SELECT id FROM item WHERE due_day = ?',
      TEST_DAY,
    )
    expect(plan).toContain('idx_item_due_day')
  })

  it('item(parent_id, child_order)：便签本内子任务排序使用索引', () => {
    const plan = planDetails(
      'EXPLAIN QUERY PLAN SELECT id FROM item WHERE parent_id = ? ORDER BY child_order ASC',
      'book-1',
    )
    expect(plan).toContain('idx_item_parent_id_child_order')
  })
})
