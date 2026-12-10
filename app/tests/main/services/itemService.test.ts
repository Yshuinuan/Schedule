import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createBoardService, type BoardService } from '../../../src/main/services/boardService'
import { createItemService, type ItemService } from '../../../src/main/services/itemService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  type TempDatabase,
} from '../helpers/database'

/** 事项服务：普通便签创建与便签框读取（真实临时 SQLite 库）。 */

let temp: TempDatabase
let items: ItemService
let boards: BoardService

beforeEach(async () => {
  temp = await createTempDatabase()
  items = createItemService({ db: temp.db, clock: temp.clock })
  boards = createBoardService({ db: temp.db, clock: temp.clock })
})

afterEach(() => {
  temp.cleanup()
})

describe('item.createPlainNote', () => {
  it('写入普通便签：kind=plain、origin_day=今天、tray_order 递增、version=1', () => {
    const first = items.createPlainNote({ bodyMd: '今天要复习坐标变换' })
    expect(first).toMatchObject({
      kind: 'plain',
      bodyMd: '今天要复习坐标变换',
      originDay: TEST_DAY,
      dueDay: null,
      priority: 0,
      status: 'pending',
      archived: false,
      trayOrder: 1,
      version: 1,
      parentId: null,
    })
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/)

    const second = items.createPlainNote({ bodyMd: '第二条' })
    expect(second.trayOrder).toBe(2)
  })

  it('origin_day 跟随注入时钟（不依赖真实日期）', () => {
    const note = items.createPlainNote({ bodyMd: '明天的事' })
    expect(note.originDay).toBe(TEST_DAY)

    temp.clock.setInstant(new Date(2026, 11, 11, 0, 30, 0))
    const tomorrowNote = items.createPlainNote({ bodyMd: '跨日后的新便签' })
    expect(tomorrowNote.originDay).toBe(TEST_DAY_NEXT)
  })
})

describe('item.listTray', () => {
  it('按 tray_order, id 排序返回便签', () => {
    const first = items.createPlainNote({ bodyMd: 'A' })
    const second = items.createPlainNote({ bodyMd: 'B' })
    const third = items.createPlainNote({ bodyMd: 'C' })

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([
      first.id,
      second.id,
      third.id,
    ])
  })

  it('排除便签本（整本不上板、不进框）', () => {
    const note = items.createPlainNote({ bodyMd: '普通便签' })
    temp.db
      .prepare(
        "INSERT INTO item (id, kind, body_md, origin_day) VALUES ('book-1', 'book', '数学复习', ?)",
      )
      .run(TEST_DAY)

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([note.id])
  })

  it('排除所选日期已在白板上的事项（其它日期不影响）', () => {
    const noteA = items.createPlainNote({ bodyMd: '上板 A' })
    const noteB = items.createPlainNote({ bodyMd: '留在框 B' })
    boards.place({ day: TEST_DAY, itemId: noteA.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([noteB.id])
    // 看明天的框时，今天已上板的 A 仍在（历史布局按日独立）。
    expect(items.listTray(TEST_DAY_NEXT).map((item) => item.id)).toEqual([noteA.id, noteB.id])
  })

  it('收纳后重新出现在框末（新收纳项排末）', () => {
    const noteA = items.createPlainNote({ bodyMd: 'A' })
    const noteB = items.createPlainNote({ bodyMd: 'B' })
    boards.place({ day: TEST_DAY, itemId: noteA.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    boards.remove({ day: TEST_DAY, itemId: noteA.id })

    expect(items.listTray(TEST_DAY).map((item) => item.id)).toEqual([noteB.id, noteA.id])
    expect(items.listTray(TEST_DAY).find((item) => item.id === noteA.id)?.trayOrder).toBe(3)
  })

  it('空库返回空数组', () => {
    expect(items.listTray(TEST_DAY)).toEqual([])
  })
})
