import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { addDays } from '../../../src/shared/date'
import { closeCurrentDatabase, getCurrentDatabase } from '../../../src/main/db/connection'
import { createSystemClock } from '../../../src/main/services/clock'
import { createItemService } from '../../../src/main/services/itemService'
import {
  createSettleStep,
  runLifecycleSteps,
  SETTLE_STEP_NAME,
} from '../../../src/main/lifecycle/steps'

/**
 * 启动步骤「跨日整理」：覆盖「整天没打开白板」——启动时把昨天未整理的板整理掉。
 * 用系统时钟的「今天/昨天」构造真实库数据，验证 returnedFromDay 与 closed_at。
 */

const cleanupTasks: Array<() => void> = []

afterEach(() => {
  closeCurrentDatabase()
  while (cleanupTasks.length > 0) cleanupTasks.pop()?.()
})

function createUserDataRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'schedule-p1-settle-step-'))
  cleanupTasks.push(() => rmSync(root, { recursive: true, force: true }))
  return root
}

describe('启动步骤：跨日整理', () => {
  it('步骤已登记；启动后整理昨天未完成独立任务，写来源日与 closed_at', async () => {
    const root = createUserDataRoot()
    await runLifecycleSteps({ userDataPath: root })

    const { db } = getCurrentDatabase()
    const today = createSystemClock().today()
    const yesterday = addDays(today, -1)

    // 造「昨天未整理」的板：1 张未完成独立任务卡。
    db.prepare('INSERT INTO board (day, created_at) VALUES (?, ?)').run(
      yesterday,
      '2026-12-10T02:00:00.000Z',
    )
    db.prepare(
      `INSERT INTO item (id, kind, title, origin_day, tray_order)
       VALUES ('task-step', 'task', '昨天没做完', ?, 1)`,
    ).run(yesterday)
    db.prepare(
      `INSERT INTO board_card (id, board_day, item_id, x, y, w, h, z_order)
       VALUES ('card-step', ?, 'task-step', 0.1, 0.1, 0.2, 0.2, 0)`,
    ).run(yesterday)

    const step = createSettleStep({ log: () => {} })
    expect(step.name).toBe(SETTLE_STEP_NAME)
    await step.run({ userDataPath: root })

    // 原卡保留、板标记已整理、任务回框并带来源日。
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM board_card WHERE board_day = ?').get(yesterday),
    ).toEqual({ count: 1 })
    expect(
      (db.prepare('SELECT closed_at FROM board WHERE day = ?').get(yesterday) as {
        readonly closed_at: string | null
      }).closed_at,
    ).not.toBeNull()

    const items = createItemService({ db, clock: createSystemClock() })
    const tray = items.listTray(today)
    expect(tray.find((item) => item.id === 'task-step')).toMatchObject({
      kind: 'task',
      returnedFromDay: yesterday,
    })
  })

  it('没有旧板时步骤幂等、不报错', async () => {
    const root = createUserDataRoot()
    await runLifecycleSteps({ userDataPath: root })
    const step = createSettleStep({ log: () => {} })
    await expect(Promise.resolve(step.run({ userDataPath: root }))).resolves.toBeUndefined()
    await expect(Promise.resolve(step.run({ userDataPath: root }))).resolves.toBeUndefined()
  })
})
