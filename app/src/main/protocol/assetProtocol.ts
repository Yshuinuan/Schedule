import { promises as fs } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/**
 * `asset://` 协议：渲染器显示库内图片副本的**唯一通道**。
 *
 * 安全模型（D2，P0af）：
 * - 只允许读取 `userData/assets/<storage_key>`，其中 storage_key 必须是
 *   「64 位小写 sha256 + 图片扩展名（png/jpg/jpeg/webp/gif）」形态；
 * - 拒绝 `..`、绝对路径、子路径、查询串/片段、用户名/端口、非白名单扩展名；
 * - 解析后用 `realpath` 校验最终路径仍在 assets 目录内（防符号链接逃逸）；
 * - **不允许 `file://`**：渲染器不能直接读盘，数据库/密钥/任意文件都不暴露给页面。
 *
 * 该模块不依赖 Electron 运行期（协议对象由调用方注入），便于单测安全拒绝用例。
 */

export const ASSET_SCHEME = 'asset'

/** 注册为 privileged scheme 的权限（必须在 app ready 之前注册）。 */
export const ASSET_PROTOCOL_PRIVILEGES = {
  standard: true,
  secure: true,
  supportFetchAPI: true,
} as const

/** 只放行图片扩展名（与 pickImage 接受的图片类型一致）。 */
export const ASSET_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'] as const

/** storage_key 形态：pickImage 复制时用 `sha256 + 原扩展名（小写）` 命名。 */
const STORAGE_KEY_PATTERN = /^[a-f0-9]{64}\.(png|jpe?g|webp|gif)$/i

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

/** 安全上限：避免异常超长 URL 进入解析。 */
const MAX_URL_LENGTH = 2048

export interface AssetSchemePrivilege {
  readonly scheme: string
  readonly privileges: {
    readonly standard: boolean
    readonly secure: boolean
    readonly supportFetchAPI: boolean
  }
}

/** 需要的最小协议接口（Electron `protocol` 模块的子集，便于测试注入）。 */
export interface AssetSchemeRegistrar {
  registerSchemesAsPrivileged(schemes: readonly AssetSchemePrivilege[]): void
}

export interface AssetProtocolHandlerRegistrar {
  handle(scheme: string, handler: (request: Request) => Response | Promise<Response>): void
}

/** 在 app ready **之前**调用：把 asset 注册为 standard/secure/supportFetchAPI 特权 scheme。 */
export function registerAssetSchemePrivileges(protocol: AssetSchemeRegistrar): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: ASSET_SCHEME, privileges: ASSET_PROTOCOL_PRIVILEGES },
  ])
}

export type AssetResolution =
  | { ok: true; storageKey: string; filePath: string; contentType: string }
  | { ok: false; status: 400 | 404; reason: string }

function deny(status: 400 | 404, reason: string): AssetResolution {
  return { ok: false, status, reason }
}

function isInside(parent: string, candidate: string): boolean {
  const rel = relative(parent, candidate)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * 把 `asset://<storage_key>` 解析成磁盘路径；任何可疑输入都返回 400/404（不泄露路径细节）。
 * 纯函数（可单测）：不依赖 Electron。
 */
export async function resolveAssetRequestUrl(
  requestUrl: string,
  userDataPath: string,
): Promise<AssetResolution> {
  if (typeof requestUrl !== 'string' || requestUrl.length === 0) return deny(400, 'empty url')
  if (requestUrl.length > MAX_URL_LENGTH) return deny(400, 'url too long')
  // 快速拒绝明显的穿越/反斜杠（URL 解析前先挡一层；后续还有严格形态校验）。
  if (requestUrl.includes('..') || requestUrl.includes('\\')) return deny(400, 'traversal')

  let parsed: URL
  try {
    parsed = new URL(requestUrl)
  } catch {
    return deny(400, 'malformed url')
  }
  if (parsed.protocol !== `${ASSET_SCHEME}:`) return deny(400, 'wrong scheme')
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') {
    return deny(400, 'credentials or port not allowed')
  }
  if (parsed.search !== '' || parsed.hash !== '') return deny(400, 'query or hash not allowed')
  // 合法形态只有 asset://<storage_key>：不允许任何 pathname（asset:///etc/passwd 这类绝对路径直接被拒）。
  if (parsed.pathname !== '' && parsed.pathname !== '/') return deny(400, 'subpath not allowed')

  const storageKey = parsed.hostname
  if (!STORAGE_KEY_PATTERN.test(storageKey)) return deny(400, 'not a storage key')

  const assetsRoot = resolve(join(userDataPath, 'assets'))
  const filePath = resolve(assetsRoot, storageKey)
  if (!isInside(assetsRoot, filePath)) return deny(400, 'outside assets')

  let realRoot: string
  let realFile: string
  try {
    realRoot = await fs.realpath(assetsRoot)
    realFile = await fs.realpath(filePath)
  } catch {
    // assets 目录或文件不存在：404（不区分「目录不存在」与「文件不存在」，避免泄露）。
    return deny(404, 'not found')
  }
  // 防符号链接逃逸：最终路径（realpath 后）必须仍在 assets 内。
  if (!isInside(realRoot, realFile)) return deny(400, 'symlink escape')
  const stat = await fs.stat(realFile)
  if (!stat.isFile()) return deny(404, 'not a file')

  const ext = storageKey.slice(storageKey.lastIndexOf('.') + 1).toLowerCase()
  const contentType = CONTENT_TYPES[ext]
  if (contentType === undefined) return deny(400, 'unsupported image type')
  return { ok: true, storageKey, filePath: realFile, contentType }
}

/** 构造 400/404/405 响应：不返回目标内容，只给简短原因（不泄露绝对路径）。 */
function denialResponse(status: 400 | 404 | 405, reason: string): Response {
  return new Response('asset not available', {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Asset-Reason': reason },
  })
}

/**
 * `protocol.handle('asset', …)` 的实际处理函数。
 * 只支持 GET/HEAD；成功时返回图片字节 + 正确 Content-Type（按哈希键缓存，immutable）。
 */
export async function handleAssetRequest(
  request: { url: string; method?: string },
  userDataPath: string,
): Promise<Response> {
  const method = (request.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') return denialResponse(405, 'method not allowed')

  const resolution = await resolveAssetRequestUrl(request.url, userDataPath)
  if (!resolution.ok) return denialResponse(resolution.status, resolution.reason)

  let bytes: Buffer
  try {
    bytes = await fs.readFile(resolution.filePath)
  } catch {
    return denialResponse(404, 'read failed')
  }
  return new Response(method === 'HEAD' ? null : bytes, {
    status: 200,
    headers: {
      'Content-Type': resolution.contentType,
      'Content-Length': String(bytes.length),
      // storage_key 是内容哈希 → 同一 URL 内容永不变，可长期缓存。
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

let registeredFor: string | null = null

/**
 * app ready 之后调用：注册 `asset://` handler（只读 `userData/assets/<storage_key>`）。
 * 幂等：启动失败「重试」会重复走启动流程，这里避免重复 handle 报错。
 */
export function registerAssetProtocolHandler(
  protocol: AssetProtocolHandlerRegistrar,
  userDataPath: string,
): void {
  const key = resolve(userDataPath)
  if (registeredFor === key) return
  protocol.handle(ASSET_SCHEME, (request) => handleAssetRequest(request, userDataPath))
  registeredFor = key
}

/** 测试/重启用：重置注册标记（生产代码不调用）。 */
export function resetAssetProtocolRegistrationForTests(): void {
  registeredFor = null
}

/** assets 目录的绝对路径（供 handlers/service 复用协议同一口径）。 */
export function assetFilePath(userDataPath: string, storageKey: string): string {
  return join(resolve(userDataPath), 'assets', storageKey)
}

/** Windows 路径分隔符导出给测试断言（避免硬编码）。 */
export const ASSET_PATH_SEPARATOR = sep
