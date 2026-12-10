import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

import { AppErrorException } from '../../../src/shared/validation'
import { createItemService } from '../../../src/main/services/itemService'
import { createTempDatabase, type TempDatabase } from '../helpers/database'

/**
 * 锁竞争：写事务等满 busy_timeout 后映射为 `BUSY` 且 `retryable: true`；
 * busy_timeout 之外不重试（返回耗时接近超时值，不会无限重试或抛原生错误）。
 */

let temp: TempDatabase | null = null
let secondConnection: Database.Database | null = null

afterEach(() => {
  secondConnection?.close()
  secondConnection = null
  temp?.cleanup()
  temp = null
})

describe('busy_timeout → BUSY 映射', () => {
  it('另一个写连接持有写锁时，写命令返回 BUSY 且可重试', async () => {
    temp = await createTempDatabase()
    // 缩短等锁时间，避免测试等 5 秒；真实连接固定 5000ms（connection.test 已断言）。
    temp.db.pragma('busy_timeout = 80')

    secondConnection = new Database(temp.databaseFile)
    secondConnection.pragma('busy_timeout = 80')
    secondConnection.exec('BEGIN IMMEDIATE')

    const items = createItemService({ db: temp.db, clock: temp.clock })
    const startedAt = Date.now()
    let caught: unknown
    try {
      items.createPlainNote({ bodyMd: '锁竞争写入' })
    } catch (error) {
      caught = error
    }
    const elapsed = Date.now() - startedAt

    expect(caught).toBeInstanceOf(AppErrorException)
    const appError = (caught as AppErrorException).appError
    expect(appError.code).toBe('BUSY')
    expect(appError.retryable).toBe(true)
    expect(appError.message.length).toBeGreaterThan(0)
    // 只等 busy_timeout，不额外重试（远小于连接默认的 5000ms）。
    expect(elapsed).toBeLessThan(2000)

    secondConnection.exec('ROLLBACK')
    // 锁释放后同一写命令可以成功提交。
    const note = items.createPlainNote({ bodyMd: '锁释放后写入' })
    expect(note.bodyMd).toBe('锁释放后写入')
  })
})
