import { randomUUID } from 'node:crypto'
import { mkdir, rename, stat, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type { Day, DecorEntryDto, DecorInput, PickedImageDto } from '../../shared/api'
import { throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import {
  deleteDecorEntriesForVersion,
  findDecorVersionByDay,
  findEffectiveDecorVersion,
  insertDecorEntry,
  insertDecorVersion,
  listDecorEntries,
} from '../db/repositories/decorRepository'
import {
  findAssetById,
  findAssetBySha256,
  insertAsset,
  type AssetRecord,
} from '../db/repositories/resourceRepository'
import { ASSET_IMAGE_EXTENSIONS, assetFilePath } from '../protocol/assetProtocol'
import { assetsDir, stagingDir, storageKeyFor } from '../storage/paths'
import type { Clock } from './clock'
import { copyToStaging, pathExists, verifyCopy } from './resourceService'

/**
 * 装饰服务（D2）：
 * - `list`：读 `effective_day <= day` 的**最近一版**；`url = asset://<storage_key>`；
 * - `pickImage`：流式复制 + sha256 去重进 `assets/`，**只建/复用 asset、不建 resource**
 *   （装饰图片不进资源库），返回像素尺寸（读不到为 null）；
 * - `saveToday`：只写「今天」整版清单（覆盖今天）；**空数组也写一版空清单**，
 *   否则会回落到昨天的版本；不动 asset。
 */

const IMAGE_MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

export interface DecorService {
  list(input: { day: Day }): DecorEntryDto[]
  pickImage(): Promise<PickedImageDto>
  saveToday(input: { entries: DecorInput[] }): DecorEntryDto[]
}

export interface DecorServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
  readonly userDataPath: string
  /** 弹图片选择器（取消返回空数组）；测试注入替身，不真的弹窗。 */
  readonly pickImageFiles: () => Promise<readonly string[]>
  /** 读取图片像素尺寸（读不到返回 null）；生产用 Electron nativeImage，测试可替身。 */
  readonly readImageSize: (absolutePath: string) => { width: number; height: number } | null
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

function imageExtensionOf(fileName: string): string {
  return extname(fileName).slice(1).toLowerCase()
}

export function createDecorService({
  db,
  clock,
  userDataPath,
  pickImageFiles,
  readImageSize,
}: DecorServiceDeps): DecorService {
  const assets = assetsDir(userDataPath)
  const staging = stagingDir(userDataPath)

  function dtoOf(asset: AssetRecord): PickedImageDto {
    let width: number | null = null
    let height: number | null = null
    try {
      const size = readImageSize(assetFilePath(userDataPath, asset.storageKey))
      if (size !== null && size.width > 0 && size.height > 0) {
        width = size.width
        height = size.height
      }
    } catch {
      // 尺寸读不到 → null（契约允许）。
    }
    return {
      assetId: asset.id,
      storageKey: asset.storageKey,
      url: `asset://${asset.storageKey}`,
      width,
      height,
    }
  }

  function mapEntries(versionId: string): DecorEntryDto[] {
    return listDecorEntries(db, versionId).map((row) => ({
      decorId: row.decorId,
      assetId: row.assetId,
      url: `asset://${row.storageKey}`,
      x: row.x,
      y: row.y,
      w: row.w,
      h: row.h,
      zOrder: row.zOrder,
    }))
  }

  return {
    list(input) {
      const version = findEffectiveDecorVersion(db, input.day)
      if (version === null) return []
      return mapEntries(version.id)
    },

    async pickImage() {
      const paths = await pickImageFiles()
      if (paths.length === 0) {
        throwAppError('INVALID_INPUT', '未选择图片', false)
      }
      const sourcePath = paths[0]
      const sourceName = basename(sourcePath)
      const extension = imageExtensionOf(sourceName)
      if (!(ASSET_IMAGE_EXTENSIONS as readonly string[]).includes(extension)) {
        throwAppError('INVALID_INPUT', '装饰只支持 png/jpg/jpeg/webp/gif 图片', false)
      }
      let sourceStat
      try {
        sourceStat = await stat(sourcePath)
      } catch {
        throwAppError('INVALID_INPUT', `无法读取图片「${sourceName}」，请确认文件仍存在`, false)
      }
      if (!sourceStat.isFile()) {
        throwAppError('INVALID_INPUT', `「${sourceName}」不是文件`, false)
      }

      await mkdir(assets, { recursive: true })
      await mkdir(staging, { recursive: true })
      const staged = await copyToStaging(sourcePath, staging, sourceStat.size)
      try {
        // 同一内容已登记过 asset（可能来自资源或其它装饰）→ 校验副本后复用，不再复制。
        const existing = findAssetBySha256(db, staged.sha256)
        if (existing !== null) {
          await verifyCopy(assets, existing.storageKey, existing.sha256, existing.sizeBytes)
          return dtoOf(existing)
        }

        const storageKey = storageKeyFor(staged.sha256, sourceName)
        const targetPath = join(assets, storageKey)
        if (await pathExists(targetPath)) {
          await verifyCopy(assets, storageKey, staged.sha256, staged.sizeBytes)
        } else {
          await rename(staged.tempPath, targetPath)
        }

        const asset: AssetRecord = {
          id: randomUUID(),
          sha256: staged.sha256,
          storageKey,
          sizeBytes: staged.sizeBytes,
          mediaType: IMAGE_MEDIA_TYPES[extension] ?? 'application/octet-stream',
          createdAt: clock.now().toISOString(),
        }
        withImmediateTransaction(db, () => {
          // 只写 asset：装饰图片**不进资源库**（不写 resource 行）。
          insertAsset(db, asset)
        })
        return dtoOf(asset)
      } finally {
        // rename 成功后 temp 已不存在；其它路径清理 staging（不碰用户源文件）。
        await unlink(staged.tempPath).catch(() => {})
      }
    },

    saveToday(input) {
      const seen = new Set<string>()
      const normalized = input.entries.map((raw) => {
        const decorId = typeof raw.decorId === 'string' ? raw.decorId.trim() : ''
        if (decorId.length === 0) {
          throwAppError('INVALID_INPUT', '装饰 id 不能为空', false)
        }
        if (seen.has(decorId)) {
          throwAppError('INVALID_INPUT', '同一版本内装饰 id 不能重复', false)
        }
        seen.add(decorId)
        if (findAssetById(db, raw.assetId) === null) {
          throwAppError('INVALID_INPUT', '装饰图片不存在，请重新选择图片', false)
        }
        const { x, y, w, h } = normalizeDecorRect(raw)
        return { decorId, assetId: raw.assetId, x, y, w, h }
      })

      const today = clock.today()
      return withImmediateTransaction(db, () => {
        let version = findDecorVersionByDay(db, today)
        if (version === null) {
          const id = randomUUID()
          insertDecorVersion(db, { id, effectiveDay: today, createdAt: clock.now().toISOString() })
          version = { id, effectiveDay: today }
        }
        deleteDecorEntriesForVersion(db, version.id)
        normalized.forEach((entry, index) => {
          insertDecorEntry(db, {
            versionId: version.id,
            decorId: entry.decorId,
            assetId: entry.assetId,
            x: entry.x,
            y: entry.y,
            w: entry.w,
            h: entry.h,
            zOrder: index,
          })
        })
        // 空数组也到这里：version 行已存在 → 今天读到的就是「空清单」，不会回落到昨天。
        return mapEntries(version.id)
      })
    },
  }
}

/** 装饰坐标/尺寸夹紧（与分区同口径：w/h∈(0,1]、x+w<=1、y+h<=1，保留 6 位小数）。 */
function normalizeDecorRect(raw: DecorInput): { x: number; y: number; w: number; h: number } {
  for (const [label, value] of [
    ['横坐标', raw.x],
    ['纵坐标', raw.y],
    ['宽度', raw.w],
    ['高度', raw.h],
  ] as const) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throwAppError('INVALID_INPUT', `装饰${label}必须是有限数字`, false)
    }
  }
  if (raw.w <= 0 || raw.h <= 0) {
    throwAppError('INVALID_INPUT', '装饰宽高必须大于 0', false)
  }
  const w = round6(Math.min(raw.w, 3))
  const h = round6(Math.min(raw.h, 3))
  return {
    x: round6(Math.min(Math.max(raw.x, Math.min(w / 2, .035) - w), 1 - Math.min(w / 2, .035))),
    y: round6(Math.min(Math.max(raw.y, Math.min(h / 2, .035) - h), 1 - Math.min(h / 2, .035))),
    w,
    h,
  }
}
