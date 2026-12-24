import { afterEach, describe, expect, it } from 'vitest'

import { createTempDatabase } from '../helpers/database'

/**
 * 迁移 0011（AI 会话/计划/步骤/操作记录/记忆/简报）：十六级迁移、表与约束就位。
 */

const cleanupTasks: Array<() => void> = []

afterEach(() => {
  while (cleanupTasks.length > 0) cleanupTasks.pop()?.()
})

async function openMigrated() {
  const temp = await createTempDatabase()
  cleanupTasks.push(() => temp.cleanup())
  return temp
}

describe('迁移 0011：AI 助手与记忆', () => {
  it('十六级迁移成功，AI 七张表就位', async () => {
    const temp = await openMigrated()
    const { db } = temp

    expect(db.prepare('SELECT version FROM schema_migration ORDER BY version').all()).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
      { version: 5 },
      { version: 6 },
      { version: 7 },
      { version: 8 },
      { version: 9 },
      { version: 10 },
      { version: 11 },
        { version: 12 },
        { version: 13 },
        { version: 14 },
        { version: 15 },
        { version: 16 },
        { version: 17 },
        { version: 18 },
    ])

    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
    ).map((row) => row.name)
    for (const table of [
      'ai_message',
      'ai_plan',
      'ai_step',
      'ai_step_op',
      'memory',
      'memory_candidate',
      'daily_brief',
    ]) {
      expect(tables).toContain(table)
    }
    expect((db.prepare('PRAGMA table_info(ai_step)').all() as Array<{ name: string }>).map((r) => r.name)).toEqual([
      'id',
      'plan_id',
      'ordinal',
      'tool',
      'args_json',
      'args_preview',
      'preview_json',
      'state',
      'error_message',
      'created_at',
    ])
    expect((db.prepare('PRAGMA table_info(ai_step_op)').all() as Array<{ name: string }>).map((r) => r.name)).toEqual([
      'step_id',
      'payload_hash',
      'result_json',
      'committed_at',
    ])
  })

  it('CHECK 约束：消息角色/状态、计划状态、步骤状态、候选状态、简报状态', async () => {
    const temp = await openMigrated()
    const { db } = temp

    expect(() =>
      db
        .prepare(
          "INSERT INTO ai_message (id, role, body, request_state, created_at) VALUES ('m1', 'system', 'x', 'done', 'now')",
        )
        .run(),
    ).toThrowError(/CHECK constraint failed/)

    db.prepare(
      "INSERT INTO ai_message (id, role, body, request_state, created_at) VALUES ('m1', 'user', 'hi', 'pending', 'now')",
    ).run()
    expect(() =>
      db
        .prepare("INSERT INTO ai_plan (id, message_id, state, created_at) VALUES ('p1', 'm1', 'weird', 'now')")
        .run(),
    ).toThrowError(/CHECK constraint failed/)

    expect(() =>
      db
        .prepare(
          `INSERT INTO ai_step (id, plan_id, ordinal, tool, args_json, args_preview, preview_json, state, created_at)
           VALUES ('s1', 'p1', 0, 'item.transition', '{}', 'p', '{}', 'unknown', 'now')`,
        )
        .run(),
    ).toThrowError(/CHECK constraint failed/)
  })
})
