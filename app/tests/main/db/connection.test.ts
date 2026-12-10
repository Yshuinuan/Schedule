import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { BUSY_TIMEOUT_MS, openDatabase } from '../../../src/main/db/connection'

/**
 * 连接与 pragmas 探针（阶段 0 退出条件：外键、FTS5、事务回滚、重启可读）。
 * 全部使用系统临时目录里的真实 SQLite 文件。
 */

const cleanupTasks: Array<() => void> = []

afterEach(() => {
  while (cleanupTasks.length > 0) cleanupTasks.pop()?.()
})

function createTempDatabaseFile(): string {
  const root = mkdtempSync(join(tmpdir(), 'schedule-p1-conn-'))
  cleanupTasks.push(() => rmSync(root, { recursive: true, force: true }))
  return join(root, 'db', 'app.db')
}

describe('数据库连接与固定 pragmas', () => {
  it('打开连接后 foreign_keys=1、journal_mode=wal、synchronous=FULL、busy_timeout=5000', () => {
    const databaseFile = createTempDatabaseFile()
    const handle = openDatabase(databaseFile)
    cleanupTasks.push(() => handle.close())

    expect(handle.db.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(handle.db.pragma('journal_mode', { simple: true })).toBe('wal')
    // SQLite synchronous：0=OFF、1=NORMAL、2=FULL、3=EXTRA。
    expect(handle.db.pragma('synchronous', { simple: true })).toBe(2)
    expect(handle.db.pragma('busy_timeout', { simple: true })).toBe(BUSY_TIMEOUT_MS)
  })

  it('重启可读：关闭后重新打开，数据仍在且仍是 WAL', () => {
    const databaseFile = createTempDatabaseFile()

    const first = openDatabase(databaseFile)
    first.db.exec('CREATE TABLE probe (id TEXT PRIMARY KEY, value TEXT NOT NULL)')
    first.db.prepare('INSERT INTO probe (id, value) VALUES (?, ?)').run('a', '阶段 0 重启探针')
    first.close()

    const second = openDatabase(databaseFile)
    cleanupTasks.push(() => second.close())
    expect(second.db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(second.db.prepare('SELECT value FROM probe WHERE id = ?').get('a')).toEqual({
      value: '阶段 0 重启探针',
    })
  })

  it('FTS5 能力探针：临时库可建虚拟表并按词命中', () => {
    const databaseFile = createTempDatabaseFile()
    const handle = openDatabase(databaseFile)
    cleanupTasks.push(() => handle.close())

    // FTS5 能力探针只验证虚拟表可建、可索引、可按词命中；
    // 中文分词策略（二元词/三元组）由阶段 4 的资源索引设计决定，本轮不做。
    handle.db.exec(`
      CREATE VIRTUAL TABLE fts_probe USING fts5(title, body);
      INSERT INTO fts_probe (title, body) VALUES ('坐标变换', '矩阵推导 图形学 复习');
    `)
    const rows = handle.db
      .prepare("SELECT title FROM fts_probe WHERE fts_probe MATCH '图形学'")
      .all() as Array<{ title: string }>
    expect(rows).toEqual([{ title: '坐标变换' }])
  })

  it('事务回滚后数据不变', () => {
    const databaseFile = createTempDatabaseFile()
    const handle = openDatabase(databaseFile)
    cleanupTasks.push(() => handle.close())

    handle.db.exec('CREATE TABLE probe (id TEXT PRIMARY KEY, value TEXT NOT NULL)')
    handle.db.prepare('INSERT INTO probe (id, value) VALUES (?, ?)').run('keep', '原值')

    handle.db.exec('BEGIN IMMEDIATE')
    handle.db.prepare('INSERT INTO probe (id, value) VALUES (?, ?)').run('rolled-back', '临时')
    handle.db.prepare('UPDATE probe SET value = ? WHERE id = ?').run('被改坏', 'keep')
    handle.db.exec('ROLLBACK')

    expect(handle.db.prepare('SELECT COUNT(*) AS count FROM probe').get()).toEqual({ count: 1 })
    expect(handle.db.prepare('SELECT value FROM probe WHERE id = ?').get('keep')).toEqual({
      value: '原值',
    })
    expect(handle.db.prepare('SELECT 1 FROM probe WHERE id = ?').get('rolled-back')).toBeUndefined()
  })
})
