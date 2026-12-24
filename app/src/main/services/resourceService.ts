import { randomUUID, createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, stat, unlink } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  ImportedResourceDto,
  LinkResourceInput,
  ResourceDeleteImpactDto,
  ResourceDto,
  ResourceFilter,
  ResourceLinkDto,
  ResourceSearchHitDto,
} from '../../shared/api'
import { AppErrorException, throwAppError } from '../../shared/validation'
import { withImmediateTransaction } from '../db/connection'
import { findItemById } from '../db/repositories/itemRepository'
import {
  findAssetBySha256,
  findAssetForResource,
  findResourceById,
  insertAsset,
  insertResource,
  linkItemResource,
  listResourceRows,
  listResourceRowsForItem,
  unlinkItemResource,
  type AssetRecord,
} from '../db/repositories/resourceRepository'
import {
  countResourcesForAsset,
  deleteAssetRow,
  deleteItemResourceLinksForResource,
  deleteResourceRow,
  findResourceIndexSource,
  listCardDaysForItems,
  listDocCardDays,
  listLinkedItems,
  queueFileGc,
} from '../db/repositories/resourceSearchRepository'
import { assetsDir, stagingDir, storageKeyFor } from '../storage/paths'
import type { Clock } from './clock'
import { MAX_TITLE_LENGTH } from './itemService'
import { createResourceSearchService, type ResourceSearchService } from './resourceSearchService'
import { foldForSearch } from './resourceText'
import { exportResource } from './resourceExport'

/**
 * 资源导入与资源库服务（阶段 4 波 2，R09）。
 *
 * 两条红线：
 * 1. **同内容只存一份副本**：流式复制到 `staging/` 的同时算 sha256 → 校验（写入字节数 /
 *    重算哈希）→ `rename` 到 `assets/<storage_key>`；同哈希已有 asset 时校验既有副本后
 *    直接复用（`deduped: true`），不再复制。
 * 2. **用户源文件永不移动/删除**：本服务只读取源文件；所有清理动作都只针对 staging 临时文件
 *    与「本次新建但数据库登记失败」的副本。
 *
 * 失败语义：单个文件失败整体抛可读错误，**不留半成品 resource 行**（DB 写入在一个事务内；
 * 新建副本若登记失败会被删除，staging 残留由波 4 清理任务处理）。
 */

export interface ResourceService {
  /** 弹系统选择器并导入选中文件（取消 → 空数组）。 */
  pickAndImport(): Promise<ImportedResourceDto[]>
  /** 导入指定路径（测试/内部用；主流程由 pickAndImport 调用）。 */
  importFiles(paths: readonly string[]): Promise<ImportedResourceDto[]>
  addUrl(input: { name: string; url: string }): ResourceDto
  list(input: { filter?: ResourceFilter; query?: string }): ResourceDto[]
  /** 名称 + 正文（FTS5）合并检索。 */
  search(input: { query: string; filter?: ResourceFilter }): ResourceSearchHitDto[]
  /** 资源被哪些事项/文档卡引用（含归档；供解除关联与删除前核对）。 */
  listLinks(input: { resourceId: string }): ResourceLinkDto[]
  /** 按事项反查其关联的全部资源（`listLinks` 的反方向；无关联=空数组，事项不存在=INVALID_INPUT）。 */
  listForItem(input: { itemId: string }): ResourceDto[]
  link(input: LinkResourceInput): void
  unlink(input: LinkResourceInput): void
  /** 删除资源；有引用 → REFERENCED（非破坏性，库不变），零引用才删并回收副本。 */
  delete(input: { resourceId: string; expectedVersion?: number }): void
  /**
   * 打开资源（交给系统默认程序/浏览器）：
   * - file → **库内副本** `userData/assets/<storage_key>`，绝不用源路径；副本缺失 → IO_FAILED；
   * - url → 再校验 http/https 后 `openExternal`；markdown → INVALID_INPUT；资源不存在 → INVALID_INPUT。
   */
  open(input: { resourceId: string }): Promise<void>
  export(input: { resourceId: string }): Promise<boolean>
}

export interface ResourceServiceDeps {
  readonly db: SqliteDatabase
  readonly clock: Clock
  readonly userDataPath: string
  /** 弹选择器并返回文件路径；取消返回空数组。由主进程注入（测试可替身）。 */
  readonly pickFiles: () => Promise<readonly string[]>
  readonly pickDestination?: (name: string) => Promise<string | null>
  /**
   * 打开本地文件（生产注入 `shell.openPath`，返回**空字符串=成功**、非空=可读错误）。
   * 测试注入假适配器，绝不真的拉起系统程序。
   */
  readonly openPath?: (absolutePath: string) => Promise<string>
  /** 用系统浏览器打开网址（生产注入 `shell.openExternal`）。 */
  readonly openExternal?: (url: string) => Promise<void>
}

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.zip': 'application/zip',
  '.html': 'text/html',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** 由扩展名推断媒体类型；未知类型用通用二进制类型。 */
function mediaTypeFor(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.')
  const extension = dotIndex >= 0 ? fileName.slice(dotIndex).toLowerCase() : ''
  return MEDIA_TYPES[extension] ?? 'application/octet-stream'
}

function normalizeName(raw: unknown, label = '资源名称'): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name.length === 0) {
    throwAppError('INVALID_INPUT', `${label}不能为空`, false)
  }
  if (name.length > MAX_TITLE_LENGTH) {
    throwAppError('INVALID_INPUT', `${label}不能超过 ${MAX_TITLE_LENGTH} 个字符`, false)
  }
  return name
}

/**
 * 规范化 http/https 网址：trim、协议与主机小写（URL 解析自带）、路径/查询/片段保留。
 * 其它协议一律拒绝（本轮资源库只收网页链接）。
 */
export function canonicalizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') {
    throwAppError('INVALID_INPUT', '网址必须是文本', false)
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    throwAppError('INVALID_INPUT', '网址不能为空', false)
  }
  if (trimmed.length > 2000) {
    throwAppError('INVALID_INPUT', '网址不能超过 2000 个字符', false)
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throwAppError('INVALID_INPUT', '网址格式不合法', false)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throwAppError('INVALID_INPUT', '只支持 http/https 网址', false)
  }
  return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`
}

/** NFKC + 大小写折叠（与 resourceText 的检索口径一致）。 */

export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** 流式计算文件 sha256（校验既有副本 / 重新核对 staging 内容用）。 */
export async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

interface StagedCopy {
  readonly tempPath: string
  readonly sha256: string
  readonly sizeBytes: number
}

/** 流式复制源文件到 staging，同时算 sha256；复制后核对字节数并重算哈希。 */
export async function copyToStaging(
  sourcePath: string,
  staging: string,
  expectedSize: number,
): Promise<StagedCopy> {
  const tempPath = join(staging, `import-${randomUUID()}.tmp`)
  const hash = createHash('sha256')
  let bytes = 0
  await pipeline(
    createReadStream(sourcePath),
    new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk)
        bytes += chunk.length
        callback(null, chunk)
      },
    }),
    createWriteStream(tempPath),
  )
  const sha256 = hash.digest('hex')
  const stagedSize = (await stat(tempPath)).size
  if (stagedSize !== bytes || bytes !== expectedSize) {
    await unlink(tempPath).catch(() => {})
    throwAppError('IO_FAILED', '导入中断：复制大小与源文件不一致，请重试', true)
  }
  const rehashed = await hashFile(tempPath)
  if (rehashed !== sha256) {
    await unlink(tempPath).catch(() => {})
    throwAppError('IO_FAILED', '导入中断：副本校验不一致，请重试', true)
  }
  return { tempPath, sha256, sizeBytes: bytes }
}

function importFailureReason(error: unknown, fileName: string): never {
  if (error instanceof AppErrorException) throw error
  const detail = error instanceof Error ? error.message : String(error)
  throwAppError('IO_FAILED', `导入「${fileName}」失败：${detail}`, true)
}

/**
 * 校验「已存在副本」：长度与内容哈希都要对得上，否则说明副本被破坏。
 * 供资源导入与装饰选图（同一 SHA 去重机制）共用。
 */
export async function verifyCopy(
  assetsDirPath: string,
  storageKey: string,
  sha256: string,
  sizeBytes: number,
): Promise<void> {
  const filePath = join(assetsDirPath, storageKey)
  const copyStat = await stat(filePath).catch(() => {
    throwAppError('IO_FAILED', '资源副本缺失，无法去重；请稍后重试', true)
  })
  if (copyStat.size !== sizeBytes) {
    throwAppError('IO_FAILED', '资源副本大小校验失败，无法去重；请稍后重试', true)
  }
  const copyHash = await hashFile(filePath)
  if (copyHash !== sha256) {
    throwAppError('IO_FAILED', '资源副本内容校验失败，无法去重；请稍后重试', true)
  }
}

export function createResourceService({
  db,
  clock,
  userDataPath,
  pickFiles,
  pickDestination,
  openPath,
  openExternal,
}: ResourceServiceDeps): ResourceService {
  const assets = assetsDir(userDataPath)
  const staging = stagingDir(userDataPath)
  const searchService: ResourceSearchService = createResourceSearchService({ db, clock })

  /** 取资源（不存在 → INVALID_INPUT）。 */
  function requireResource(resourceId: string): ResourceDto {
    const resource = findResourceById(db, resourceId)
    if (resource === null) {
      throwAppError('INVALID_INPUT', '要操作的资源不存在，可能已被删除，请刷新后重试', false)
    }
    return resource
  }

  /**
   * 汇总删除影响（非破坏性）：事项引用（含归档，带 cardDays）+ 文档卡天数。
   * `assetShared` 恒 false（本轮不判断装饰引用）。
   */
  function collectImpact(resource: ResourceDto): ResourceDeleteImpactDto {
    const linkedRows = listLinkedItems(db, resource.id)
    const cardDaysByItem = listCardDaysForItems(
      db,
      linkedRows.map((row) => row.itemId),
    )
    const links: ResourceLinkDto[] = linkedRows.map((row) => ({
      itemId: row.itemId,
      title: row.title,
      kind: row.kind,
      parentTitle: row.parentTitle,
      archived: row.archived,
      cardDays: cardDaysByItem.get(row.itemId) ?? [],
    }))
    const docCardDays =
      resource.kind === 'markdown' && resource.docId !== null
        ? listDocCardDays(db, resource.docId)
        : []
    return { links, docCardDays, assetShared: false }
  }

  function resourceOrThrow(resourceId: string): ResourceDto {
    const resource = findResourceById(db, resourceId)
    if (resource === null) throw new Error('写入资源后未能读回，数据库状态异常')
    return resource
  }

  async function importOneFile(rawPath: string): Promise<ImportedResourceDto> {
    const sourceName = basename(rawPath)
    const sourcePath = resolve(rawPath)
    let sourceStat
    try {
      sourceStat = await stat(sourcePath)
    } catch {
      throwAppError('INVALID_INPUT', `无法读取文件「${sourceName}」，请确认文件仍存在`, false)
    }
    if (!sourceStat.isFile()) {
      throwAppError('INVALID_INPUT', `「${sourceName}」不是文件`, false)
    }

    let staged: StagedCopy
    try {
      staged = await copyToStaging(sourcePath, staging, sourceStat.size)
    } catch (error) {
      importFailureReason(error, sourceName)
    }

    try {
      const existingAsset = findAssetBySha256(db, staged.sha256)
      if (existingAsset !== null) {
        // 同内容：校验既有副本后只新建 resource 行，不再复制文件。
        await verifyCopy(assets, existingAsset.storageKey, existingAsset.sha256, existingAsset.sizeBytes)
        const resourceId = randomUUID()
        withImmediateTransaction(db, () => {
          insertResource(db, {
            id: resourceId,
            kind: 'file',
            name: sourceName,
            assetId: existingAsset.id,
            canonicalUrl: null,
            docId: null,
            createdAt: clock.now().toISOString(),
          })
        })
        const resource = resourceOrThrow(resourceId)
        searchService.reindexResource(resourceId)
        return { resource, deduped: true }
      }

      const storageKey = storageKeyFor(staged.sha256, sourceName)
      const targetPath = join(assets, storageKey)
      const targetAlreadyPresent = await pathExists(targetPath)
      if (targetAlreadyPresent) {
        // 上次中断只留下了副本文件、没有 asset 行：校验后直接登记（不重复复制）。
        await verifyCopy(assets, storageKey, staged.sha256, staged.sizeBytes)
      } else {
        await rename(staged.tempPath, targetPath)
      }

      const assetId = randomUUID()
      const resourceId = randomUUID()
      const asset: AssetRecord = {
        id: assetId,
        sha256: staged.sha256,
        storageKey,
        sizeBytes: staged.sizeBytes,
        mediaType: mediaTypeFor(sourceName),
        createdAt: clock.now().toISOString(),
      }
      try {
        withImmediateTransaction(db, () => {
          insertAsset(db, asset)
          insertResource(db, {
            id: resourceId,
            kind: 'file',
            name: sourceName,
            assetId,
            canonicalUrl: null,
            docId: null,
            createdAt: clock.now().toISOString(),
          })
        })
      } catch (error) {
        // 登记失败：删除本次新建的副本文件，避免留下无主资产（用户源文件不受影响）。
        if (!targetAlreadyPresent) {
          await unlink(targetPath).catch(() => {})
        }
        throw error
      }
      const resource = resourceOrThrow(resourceId)
      searchService.reindexResource(resourceId)
      return { resource, deduped: false }
    } finally {
      // staging 临时文件：rename 成功后已不存在；其余情况清理掉（不碰用户源文件）。
      await unlink(staged.tempPath).catch(() => {})
    }
  }
  async function prepareDirs(): Promise<void> {
    await mkdir(assets, { recursive: true })
    await mkdir(staging, { recursive: true })
  }

  async function importFiles(paths: readonly string[]): Promise<ImportedResourceDto[]> {
    if (paths.length === 0) return []
    await prepareDirs()
    const imported: ImportedResourceDto[] = []
    for (const path of paths) {
      imported.push(await importOneFile(path))
    }
    return imported
  }

  return {
    async pickAndImport() {
      const picked = await pickFiles()
      if (picked.length === 0) return []
      return importFiles(picked)
    },

    importFiles,

    addUrl(input) {
      const name = normalizeName(input.name, '资源名称')
      const canonicalUrl = canonicalizeHttpUrl(input.url)
      const resourceId = randomUUID()
      withImmediateTransaction(db, () => {
        insertResource(db, {
          id: resourceId,
          kind: 'url',
          name,
          assetId: null,
          canonicalUrl,
          docId: null,
          createdAt: clock.now().toISOString(),
        })
      })
      return resourceOrThrow(resourceId)
    },

    list(input) {
      const filter = input.filter ?? 'all'
      const query = typeof input.query === 'string' ? input.query.trim() : ''
      const foldedQuery = query.length > 0 ? foldForSearch(query) : null

      return listResourceRows(db).filter((resource) => {
        if (filter === 'unlinked') {
          if (resource.linkedItemCount !== 0) return false
        } else if (filter !== 'all' && resource.kind !== filter) {
          return false
        }
        if (foldedQuery !== null && !foldForSearch(resource.name).includes(foldedQuery)) {
          return false
        }
        return true
      })
    },

    link(input) {
      withImmediateTransaction(db, () => {
        if (findItemById(db, input.itemId) === null) {
          throwAppError('INVALID_INPUT', '要关联的事项不存在，可能已被删除', false)
        }
        if (findResourceById(db, input.resourceId) === null) {
          throwAppError('INVALID_INPUT', '要关联的资源不存在，可能已被删除', false)
        }
        linkItemResource(db, input.itemId, input.resourceId)
      })
    },

    unlink(input) {
      withImmediateTransaction(db, () => {
        if (findItemById(db, input.itemId) === null) {
          throwAppError('INVALID_INPUT', '要解除关联的事项不存在，可能已被删除', false)
        }
        if (findResourceById(db, input.resourceId) === null) {
          throwAppError('INVALID_INPUT', '要解除关联的资源不存在，可能已被删除', false)
        }
        unlinkItemResource(db, input.itemId, input.resourceId)
      })
    },

    search(input) {
      return searchService.search(input)
    },

    listLinks(input) {
      const resource = requireResource(input.resourceId)
      return collectImpact(resource).links
    },

    listForItem(input) {
      // 归档事项**仍存在**，正常返回其资源（不按 archived 过滤）；
      // 只有物理删除/不存在才报 INVALID_INPUT；无关联返回空数组，不是错误。
      if (findItemById(db, input.itemId) === null) {
        throwAppError('INVALID_INPUT', '事项不存在，可能已被永久删除，请刷新后重试', false)
      }
      return listResourceRowsForItem(db, input.itemId)
    },

    delete(input) {
      withImmediateTransaction(db, () => {
        const resource = requireResource(input.resourceId)
        // 0008 的 resource 表没有 version 列（契约的 expectedVersion 为预留字段），
        // 本轮不校验；如后续给 resource 加版本，在此处补 STALE_VERSION。
        const impact = collectImpact(resource)
        const referenceCount = impact.links.length + impact.docCardDays.length
        if (referenceCount > 0) {
          // REFERENCED 是非破坏性拒绝：库内一行都不动，只把清单带回给 UI。
          throwAppError(
            'REFERENCED',
            `还有 ${referenceCount} 处引用，请先解除关联再删除`,
            false,
            impact,
          )
        }

        // 需要 asset 信息（回收判断）时先取来源，再删索引与资源行。
        const source = findResourceIndexSource(db, resource.id)
        searchService.removeResourceIndex(resource.id)
        deleteItemResourceLinksForResource(db, resource.id) // 防御性：零引用时应为 0 行
        deleteResourceRow(db, resource.id)

        if (resource.kind === 'file' && source !== null && source.assetId !== null && source.assetStorageKey !== null) {
          // 只有确认没有其它 resource 行仍指向同一 asset 时，才入回收队列并删 asset 登记。
          const remaining = countResourcesForAsset(db, source.assetId, null)
          if (remaining === 0) {
            queueFileGc(db, source.assetStorageKey, clock.now().toISOString())
            deleteAssetRow(db, source.assetId)
          }
        }
        // markdown 资源删除不删 document（正文属文档）。
      })
    },

    async export(input) {
      const source = findResourceIndexSource(db, input.resourceId)
      if (!source) throwAppError('INVALID_INPUT', '要导出的资源不存在，请刷新后重试', false)
      if (!pickDestination) throwAppError('IO_FAILED', '系统另存为窗口不可用', true)
      return exportResource(source, userDataPath, pickDestination)
    },

    async open(input) {
      const resource = requireResource(input.resourceId)

      // markdown：本轮不交给系统程序（文档走应用内全文窗）。
      if (resource.kind === 'markdown') {
        throwAppError('INVALID_INPUT', '文档请在全文窗中查看', false)
      }

      // url：导入时已校验，这里**再校验一次**，只允许 http/https。
      if (resource.kind === 'url') {
        const rawUrl = resource.canonicalUrl ?? ''
        let parsed: URL
        try {
          parsed = new URL(rawUrl)
        } catch {
          throwAppError('INVALID_INPUT', '网址无效，无法打开', false)
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throwAppError('INVALID_INPUT', '只允许打开 http/https 网址', false)
        }
        if (openExternal === undefined) {
          throwAppError('IO_FAILED', '系统打开能力不可用', true)
        }
        try {
          await openExternal(parsed.href)
        } catch (error) {
          throwAppError('IO_FAILED', `打开网址失败：${readableError(error)}`, true)
        }
        return
      }

      // file：只打开**库内副本**（userData/assets/<storage_key>），绝不用用户原始路径。
      const asset = findAssetForResource(db, resource.id)
      if (asset === null) {
        throwAppError('IO_FAILED', '副本已丢失，请重新导入', false)
      }
      const copyPath = join(assets, asset.storageKey)
      if (!existsSync(copyPath)) {
        throwAppError('IO_FAILED', '副本已丢失，请重新导入', false)
      }
      if (openPath === undefined) {
        throwAppError('IO_FAILED', '系统打开能力不可用', true)
      }
      let failure: string
      try {
        failure = await openPath(copyPath)
      } catch (error) {
        failure = readableError(error)
      }
      if (typeof failure === 'string' && failure.length > 0) {
        throwAppError('IO_FAILED', `无法打开文件：${readableError(failure)}`, true)
      }
    },
  }
}

/** 把系统/异常错误转成单行、可读、限长的 message（不透传堆栈）。 */
function readableError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const singleLine = text.replace(/\s+/g, ' ').trim()
  return singleLine.length > 200 ? `${singleLine.slice(0, 200)}…` : singleLine || '未知错误'
}
