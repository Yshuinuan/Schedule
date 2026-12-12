import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { closeCurrentDatabase, getCurrentDatabase } from '../../../src/main/db/connection'
import {
  createFileGcStep,
  FILE_GC_STEP_NAME,
  runLifecycleSteps,
} from '../../../src/main/lifecycle/steps'

/**
 * 启动步骤「资源副本回收」：扫 file_gc，删副本文件并出队；
 * 文件已不存在视为成功；单个失败保留队列行 + last_error，不阻塞启动。
 */

const cleanupTasks: Array<() => void> = []

afterEach(() => {
  closeCurrentDatabase()
  while (cleanupTasks.length > 0) cleanupTasks.pop()?.()
})

function createUserDataRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'schedule-p1-filegc-'))
  cleanupTasks.push(() => rmSync(root, { recursive: true, force: true }))
  return root
}

async function openApp(userDataPath: string): Promise<void> {
  await runLifecycleSteps({ userDataPath })
}

function fileGcRows(): Array<{ readonly storage_key: string; readonly last_error: string | null }> {
  const { db } = getCurrentDatabase()
  return db.prepare('SELECT storage_key, last_error FROM file_gc ORDER BY storage_key').all() as Array<{
    readonly storage_key: string
    readonly last_error: string | null
  }>
}

describe('启动步骤：资源副本回收', () => {
  it('步骤已登记；清理存在的副本文件并出队', async () => {
    const root = createUserDataRoot()
    await openApp(root)
    const assets = join(root, 'assets')
    mkdirSync(assets, { recursive: true })
    writeFileSync(join(assets, 'sha-1.txt'), '回收内容')

    const { db } = getCurrentDatabase()
    db.prepare("INSERT INTO file_gc (storage_key, queued_at) VALUES ('sha-1.txt', 'now')").run()

    const step = createFileGcStep({ log: () => {} })
    expect(step.name).toBe(FILE_GC_STEP_NAME)
    await step.run({ userDataPath: root })

    expect(existsSync(join(assets, 'sha-1.txt'))).toBe(false)
    expect(fileGcRows()).toEqual([])
  })

  it('副本文件已不存在视为清理成功（出队、不报错）', async () => {
    const root = createUserDataRoot()
    await openApp(root)
    const { db } = getCurrentDatabase()
    db.prepare("INSERT INTO file_gc (storage_key, queued_at) VALUES ('missing.txt', 'now')").run()

    await createFileGcStep({ log: () => {} }).run({ userDataPath: root })
    expect(fileGcRows()).toEqual([])
  })

  it('单个失败保留队列行并记 last_error，不阻塞启动', async () => {
    const root = createUserDataRoot()
    await openApp(root)
    const assets = join(root, 'assets')
    // 用「同名目录」制造 unlink 失败（Windows 上删除目录会报 EPERM/EISDIR）。
    mkdirSync(join(assets, 'locked-key'), { recursive: true })
    const { db } = getCurrentDatabase()
    db.prepare("INSERT INTO file_gc (storage_key, queued_at) VALUES ('locked-key', 'now')").run()

    const step = createFileGcStep({ log: () => {} })
    await expect(step.run({ userDataPath: root })).resolves.toBeUndefined()

    const rows = fileGcRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].storage_key).toBe('locked-key')
    expect(rows[0].last_error).not.toBeNull()
  })
})
