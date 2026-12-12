import { afterEach, describe, expect, it } from 'vitest'

import { loadBundledMigrations, runMigrations } from '../../../src/main/db/migrate'
import { createTempDatabase, TEST_DAY } from '../helpers/database'

/**
 * 迁移 0007（document / document_revision / board_card 重建）：
 * 六级结构先插入既有事项卡，再跑 0007，验证**卡片数据不丢**且新表约束生效。
 */

const cleanupTasks: Array<() => void> = []

afterEach(() => {
  while (cleanupTasks.length > 0) cleanupTasks.pop()?.()
})

/** 先只跑 0001–0006，返回可继续跑 0007 的 temp 库。 */
async function openBefore0007() {
  const all = loadBundledMigrations()
  const temp = await createTempDatabase({ migrations: all.slice(0, 6) })
  cleanupTasks.push(() => temp.cleanup())
  return { temp, all: all.slice(0, 7) }
}

async function apply0007(temp: Awaited<ReturnType<typeof openBefore0007>>['temp'], all: ReturnType<typeof loadBundledMigrations>) {
  return runMigrations(temp.db, {
    migrations: all,
    backupDir: temp.backupDir,
  })
}

describe('迁移 0007：既有 board_card 数据保留', () => {
  it('先插事项卡再跑 0007：卡原样仍在（id/坐标/层序/版本不变、doc_id 为 NULL），旧索引重建', async () => {
    const { temp, all } = await openBefore0007()
    const { db } = temp

    db.prepare("INSERT INTO board (day, created_at) VALUES (?, '2026-12-10T02:00:00.000Z')").run(
      TEST_DAY,
    )
    db.prepare(
      "INSERT INTO item (id, kind, title, origin_day) VALUES ('item-before-0007', 'task', '迁移前事项', ?)",
    ).run(TEST_DAY)
    db.prepare(
      `INSERT INTO board_card (id, board_day, item_id, x, y, w, h, z_order, version)
       VALUES ('card-before-0007', ?, 'item-before-0007', 0.11, 0.22, 0.25, 0.3, 4, 3)`,
    ).run(TEST_DAY)
    // 0007 之前的 board_card 没有 doc_id 列。
    const columnsBefore = (
      db.prepare('PRAGMA table_info(board_card)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(columnsBefore).not.toContain('doc_id')

    const result = await apply0007(temp, all)
    expect(result.appliedVersions).toEqual([7])
    expect(result.currentVersion).toBe(7)

    // 卡片数据原样保留。
    const card = db
      .prepare(
        `SELECT id, board_day, item_id, doc_id, x, y, w, h, z_order, version
         FROM board_card WHERE id = 'card-before-0007'`,
      )
      .get() as Record<string, unknown>
    expect(card).toEqual({
      id: 'card-before-0007',
      board_day: TEST_DAY,
      item_id: 'item-before-0007',
      doc_id: null,
      x: 0.11,
      y: 0.22,
      w: 0.25,
      h: 0.3,
      z_order: 4,
      version: 3,
    })

    const columnsAfter = (
      db.prepare('PRAGMA table_info(board_card)').all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(columnsAfter).toEqual(expect.arrayContaining(['item_id', 'doc_id']))

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'board_card'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_board_card_board_day_z_order', 'idx_board_card_day_doc', 'idx_board_card_doc']),
    )
    expect(db.prepare('SELECT COUNT(*) AS count FROM schema_migration').get()).toEqual({ count: 7 })
  })
})

describe('迁移 0007：board_card 约束（恰一非空 / 同日唯一）', () => {
  it('空卡、双目标卡被 CHECK 拒；事项卡与文档卡可同日并存；同日同文档/同事项重复被 UNIQUE 拒', async () => {
    const { temp, all } = await openBefore0007()
    await apply0007(temp, all)
    const { db } = temp

    db.prepare("INSERT INTO board (day, created_at) VALUES (?, '2026-12-10T02:00:00.000Z')").run(
      TEST_DAY,
    )
    db.prepare(
      "INSERT INTO item (id, kind, title, origin_day) VALUES ('item-1', 'task', '任务', ?)",
    ).run(TEST_DAY)
    db.prepare(
      "INSERT INTO document (id, home_day, title) VALUES ('doc-1', ?, '文档一')",
    ).run(TEST_DAY)
    db.prepare(
      "INSERT INTO document (id, home_day, title) VALUES ('doc-2', ?, '文档二')",
    ).run(TEST_DAY)

    const insertCard = (id: string, itemId: string | null, docId: string | null) =>
      db
        .prepare(
          `INSERT INTO board_card (id, board_day, item_id, doc_id, x, y, w, h, z_order)
           VALUES (?, ?, ?, ?, 0.1, 0.1, 0.2, 0.2, 0)`,
        )
        .run(id, TEST_DAY, itemId, docId)

    // 恰一非空：两个都 NULL、两个都非空都被拒。
    expect(() => insertCard('bad-none', null, null)).toThrowError(/CHECK constraint failed/)
    expect(() => insertCard('bad-both', 'item-1', 'doc-1')).toThrowError(
      /CHECK constraint failed/,
    )

    // 事项卡 + 文档卡同日可并存。
    expect(() => insertCard('card-item', 'item-1', null)).not.toThrow()
    expect(() => insertCard('card-doc-1', null, 'doc-1')).not.toThrow()
    // 同日不同文档可并存；同日同文档第二张被部分唯一索引拒绝。
    expect(() => insertCard('card-doc-2', null, 'doc-2')).not.toThrow()
    expect(() => insertCard('card-doc-1-dup', null, 'doc-1')).toThrowError(
      /UNIQUE constraint failed/,
    )
    // 同日同事项第二张仍被原 UNIQUE(board_day, item_id) 拒绝。
    expect(() => insertCard('card-item-dup', 'item-1', null)).toThrowError(
      /UNIQUE constraint failed/,
    )
  })
})
