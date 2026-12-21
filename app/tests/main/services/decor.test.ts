import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AppError } from '../../../src/shared/api'
import { AppErrorException } from '../../../src/shared/validation'
import {
  insertAsset,
  type AssetRecord,
} from '../../../src/main/db/repositories/resourceRepository'
import { createDecorService, type DecorService } from '../../../src/main/services/decorService'
import {
  createTempDatabase,
  TEST_DAY,
  TEST_DAY_NEXT,
  type TempDatabase,
} from '../helpers/database'

/**
 * D2：装饰版本 + 选图。
 * 硬断言：
 * - 今天改版后昨天读旧版；
 * - 空数组写空版、不回落到昨天；
 * - 同图 pickImage 复用同一个 asset 且不建 resource。
 */

const DAY_3 = '2026-12-12'

let temp: TempDatabase
let decor: DecorService
let pickedPaths: string[]
let readSize: { width: number; height: number } | null

beforeEach(async () => {
  temp = await createTempDatabase()
  pickedPaths = []
  readSize = { width: 800, height: 600 }
  decor = createDecorService({
    db: temp.db,
    clock: temp.clock,
    userDataPath: temp.root,
    pickImageFiles: async () => pickedPaths,
    readImageSize: () => readSize,
  })
})

afterEach(() => {
  temp.cleanup()
})

function captureAppError(call: () => unknown): AppError {
  try {
    call()
  } catch (error) {
    if (error instanceof AppErrorException) return error.appError
    throw error
  }
  throw new Error('期望抛出 AppErrorException，但调用成功')
}

function createAssetRow(): AssetRecord {
  const sha = randomUUID().replace(/-/g, '')
  const asset: AssetRecord = {
    id: randomUUID(),
    sha256: sha,
    storageKey: `${sha}.png`,
    sizeBytes: 123,
    mediaType: 'image/png',
    createdAt: '2026-12-10T02:00:00.000Z',
  }
  insertAsset(temp.db, asset)
  return asset
}

function entry(decorId: string, assetId: string, overrides: Partial<{ x: number; y: number; w: number; h: number }> = {}) {
  return { decorId, assetId, x: 0.1, y: 0.1, w: 0.2, h: 0.2, ...overrides }
}

function count(table: string): number {
  return (temp.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
}

function setNow(day: string): void {
  const [year, month, date] = day.split('-').map(Number)
  temp.clock.setInstant(new Date(year, month - 1, date, 10, 0, 0))
}

describe('decor.list / saveToday：按日版本', () => {
  it('无版本 → []；saveToday 写今天整版（zOrder 按传入顺序，url=asset://<storageKey>）', () => {
    expect(decor.list({ day: TEST_DAY })).toEqual([])
    const assetA = createAssetRow()
    const assetB = createAssetRow()

    const saved = decor.saveToday({
      entries: [entry('d1', assetA.id), entry('d2', assetB.id)],
    })
    expect(saved.map((row) => row.decorId)).toEqual(['d1', 'd2'])
    expect(saved.map((row) => row.zOrder)).toEqual([0, 1])
    expect(saved[0].url).toBe(`asset://${assetA.storageKey}`)
    expect(saved[1].url).toBe(`asset://${assetB.storageKey}`)
    expect(count('decor_version')).toBe(1)
    expect(count('decor_entry')).toBe(2)

    expect(decor.list({ day: TEST_DAY })).toEqual(saved)
    // 历史/未来在无版本时回落到最近生效版本。
    expect(decor.list({ day: TEST_DAY_NEXT }).map((row) => row.decorId)).toEqual(['d1', 'd2'])
  })

  it('今天改版后昨天读旧版（硬断言）', () => {
    const oldAsset = createAssetRow()
    const newAsset = createAssetRow()
    const oldVersion = decor.saveToday({ entries: [entry('old', oldAsset.id)] })
    expect(oldVersion.map((row) => row.decorId)).toEqual(['old'])

    setNow(TEST_DAY_NEXT)
    const newVersion = decor.saveToday({ entries: [entry('new', newAsset.id)] })
    expect(newVersion.map((row) => row.decorId)).toEqual(['new'])

    // 昨天读旧版；今天读新版。
    expect(decor.list({ day: TEST_DAY }).map((row) => row.decorId)).toEqual(['old'])
    expect(decor.list({ day: TEST_DAY_NEXT }).map((row) => row.decorId)).toEqual(['new'])
    expect(count('decor_version')).toBe(2)
  })

  it('空数组也写一版空清单，不回落到昨天（硬断言）', () => {
    const asset = createAssetRow()
    setNow(TEST_DAY)
    decor.saveToday({ entries: [entry('昨天有图', asset.id)] })

    setNow(TEST_DAY_NEXT)
    decor.saveToday({ entries: [entry('今天有图', asset.id)] })

    setNow(DAY_3)
    const empty = decor.saveToday({ entries: [] })

    expect(empty).toEqual([])
    expect(decor.list({ day: DAY_3 })).toEqual([]) // 不回落到昨天
    expect(decor.list({ day: TEST_DAY_NEXT }).map((row) => row.decorId)).toEqual(['今天有图'])
    expect(decor.list({ day: TEST_DAY }).map((row) => row.decorId)).toEqual(['昨天有图'])
    expect(count('decor_version')).toBe(3)
    // 空版本行仍在，证明不是"没写版本所以回落"。
    expect(temp.db.prepare('SELECT COUNT(*) AS count FROM decor_version WHERE effective_day = ?').get(DAY_3)).toEqual({ count: 1 })
  })

  it('同一天重复保存 = 覆盖今天整版（版本日唯一），历史版本不动', () => {
    const asset = createAssetRow()
    setNow(TEST_DAY)
    decor.saveToday({ entries: [entry('a', asset.id)] })
    setNow(TEST_DAY_NEXT)
    decor.saveToday({ entries: [entry('b', asset.id)] })
    setNow(TEST_DAY_NEXT)
    const overwritten = decor.saveToday({ entries: [entry('c', asset.id), entry('d', asset.id)] })

    expect(overwritten.map((row) => row.decorId)).toEqual(['c', 'd'])
    expect(count('decor_version')).toBe(2)
    expect(decor.list({ day: TEST_DAY }).map((row) => row.decorId)).toEqual(['a'])
    expect(decor.list({ day: TEST_DAY_NEXT }).map((row) => row.decorId)).toEqual(['c', 'd'])
    // 重复覆盖不删 asset。
    expect(count('asset')).toBe(1)
  })

  it('坐标夹紧；asset 不存在/decorId 重复 → INVALID_INPUT 且不改已有版本', () => {
    const asset = createAssetRow()
    const kept = decor.saveToday({ entries: [entry('kept', asset.id)] })
    const clamped = decor.saveToday({
      entries: [entry('big', asset.id, { x: 0.8, y: 0.9, w: 2, h: 2 })],
    })
    expect(clamped).toHaveLength(1)
    expect(clamped[0]).toMatchObject({ x: .8, y: .9, w: 2, h: 2 })

    expect(
      captureAppError(() => decor.saveToday({ entries: [entry('missing', 'no-asset')] })).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() =>
        decor.saveToday({ entries: [entry('dup', asset.id), entry('dup', asset.id)] }),
      ).code,
    ).toBe('INVALID_INPUT')
    expect(
      captureAppError(() => decor.saveToday({ entries: [entry('bad-size', asset.id, { w: 0 })] })).code,
    ).toBe('INVALID_INPUT')
    // 非法保存不改变已有版本（校验先于事务）。
    expect(decor.list({ day: TEST_DAY }).map((row) => row.decorId)).toEqual(['big'])
    expect(kept).toHaveLength(1)
  })
})

describe('decor.pickImage：asset 去重、不进资源库', () => {
  function writeImage(name: string, content = 'same-image-bytes'): string {
    const dir = join(temp.root, 'sources')
    mkdirSync(dir, { recursive: true })
    const path = join(dir, name)
    writeFileSync(path, content, 'utf8')
    return path
  }

  it('同图两次 pickImage 复用同一个 asset，且不建 resource（硬断言）', async () => {
    const pathA = writeImage('one.png')
    pickedPaths = [pathA]
    const first = await decor.pickImage()
    expect(first).toMatchObject({ width: 800, height: 600 })
    expect(first.url).toBe(`asset://${first.storageKey}`)
    expect(count('asset')).toBe(1)
    expect(count('resource')).toBe(0)

    // 另一路径、同内容：sha256 相同 → 复用同一 asset，不再复制。
    const pathB = writeImage('two.png')
    pickedPaths = [pathB]
    const second = await decor.pickImage()
    expect(second.assetId).toBe(first.assetId)
    expect(second.storageKey).toBe(first.storageKey)
    expect(count('asset')).toBe(1)
    expect(count('resource')).toBe(0)
    // assets/ 下只有一份文件。
    const files = readdirSync(join(temp.root, 'assets'))
    expect(files).toEqual([first.storageKey])
  })

  it('尺寸读不到 → width/height 为 null；取消选择/非图片扩展名 → INVALID_INPUT', async () => {
    readSize = null
    pickedPaths = [writeImage('no-size.png')]
    const picked = await decor.pickImage()
    expect(picked.width).toBeNull()
    expect(picked.height).toBeNull()

    pickedPaths = []
    await expect(decor.pickImage()).rejects.toMatchObject({ appError: { code: 'INVALID_INPUT' } })

    pickedPaths = [writeImage('not-image.txt')]
    await expect(decor.pickImage()).rejects.toMatchObject({ appError: { code: 'INVALID_INPUT' } })
  })
})
