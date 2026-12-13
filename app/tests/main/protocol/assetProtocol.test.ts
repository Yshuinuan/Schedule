import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  ASSET_PROTOCOL_PRIVILEGES,
  ASSET_SCHEME,
  handleAssetRequest,
  registerAssetProtocolHandler,
  registerAssetSchemePrivileges,
  resetAssetProtocolRegistrationForTests,
  resolveAssetRequestUrl,
  type AssetSchemePrivilege,
  type AssetSchemeRegistrar,
} from '../../../src/main/protocol/assetProtocol'

const VALID_KEY = `${'a'.repeat(64)}.png`
const MISSING_KEY = `${'b'.repeat(64)}.png`
const IMAGE_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])

let userDataPath = ''

beforeEach(async () => {
  userDataPath = await mkdtemp(join(tmpdir(), 'asset-protocol-'))
  await mkdir(join(userDataPath, 'assets'), { recursive: true })
  await writeFile(join(userDataPath, 'assets', VALID_KEY), IMAGE_BYTES)
  // 数据库/密钥类文件放在 assets 之外：任何被放行的 URL 都不允许读到它们。
  await mkdir(join(userDataPath, 'db'), { recursive: true })
  await writeFile(join(userDataPath, 'db', 'app.db'), 'SECRET-DATABASE-CONTENT')
  resetAssetProtocolRegistrationForTests()
})

afterEach(async () => {
  await rm(userDataPath, { recursive: true, force: true })
})

describe('asset:// 协议：合法图片副本', () => {
  it('合法 storage_key 返回图片字节与正确 Content-Type', async () => {
    const response = await handleAssetRequest({ url: `asset://${VALID_KEY}` }, userDataPath)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toContain('immutable')
    const body = Buffer.from(await response.arrayBuffer())
    expect(body.equals(IMAGE_BYTES)).toBe(true)
  })

  it('HEAD 只返回头不返回内容', async () => {
    const response = await handleAssetRequest({ url: `asset://${VALID_KEY}`, method: 'HEAD' }, userDataPath)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
    expect(response.headers.get('content-length')).toBe(String(IMAGE_BYTES.length))
  })

  it('不存在的 storage_key → 404（不泄露内容）', async () => {
    const response = await handleAssetRequest({ url: `asset://${MISSING_KEY}` }, userDataPath)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('SECRET')
  })
})

describe('asset:// 协议：安全拒绝用例（任务书要求的三条）', () => {
  it('asset://../db/app.db 被拒且不返回数据库内容', async () => {
    const response = await handleAssetRequest({ url: 'asset://../db/app.db' }, userDataPath)
    expect([400, 404]).toContain(response.status)
    expect(await response.text()).not.toContain('SECRET-DATABASE-CONTENT')
  })

  it('asset:///etc/passwd 被拒（绝对路径）', async () => {
    const response = await handleAssetRequest({ url: 'asset:///etc/passwd' }, userDataPath)
    expect([400, 404]).toContain(response.status)
    expect(await response.text()).not.toContain('root:')
  })

  it('asset://x.exe 被拒（扩展名不在图片白名单）', async () => {
    const response = await handleAssetRequest({ url: 'asset://x.exe' }, userDataPath)
    expect([400, 404]).toContain(response.status)
  })
})

describe('asset:// 协议：其它可疑输入', () => {
  it.each([
    ['叠加查询串', `asset://${VALID_KEY}?x=1`],
    ['叠加片段', `asset://${VALID_KEY}#x`],
    ['子路径', `asset://${VALID_KEY}/extra`],
    ['编码穿越', 'asset://%2e%2e/%2e%2e/db/app.db'],
    ['非 asset scheme', 'https://example.com/x.png'],
    ['带端口', `asset://${VALID_KEY}:8080`],
    ['带凭据', `asset://user:pass@${VALID_KEY}`],
  ])('%s 被拒', async (_label, url) => {
    const resolution = await resolveAssetRequestUrl(url, userDataPath)
    expect(resolution.ok).toBe(false)
    if (!resolution.ok) expect([400, 404]).toContain(resolution.status)
    const response = await handleAssetRequest({ url }, userDataPath)
    expect([400, 404]).toContain(response.status)
    expect(await response.text()).not.toContain('SECRET')
  })

  it('非 GET/HEAD 方法 → 405', async () => {
    const response = await handleAssetRequest({ url: `asset://${VALID_KEY}`, method: 'POST' }, userDataPath)
    expect(response.status).toBe(405)
  })

  it('空 URL / 超长 URL 被拒', async () => {
    expect((await handleAssetRequest({ url: '' }, userDataPath)).status).toBe(400)
    expect((await handleAssetRequest({ url: `asset://${'a'.repeat(3000)}` }, userDataPath)).status).toBe(400)
  })
})

describe('asset:// 注册', () => {
  it('注册 privileged scheme：standard/secure/supportFetchAPI', () => {
    const registered: AssetSchemePrivilege[][] = []
    const registrar: AssetSchemeRegistrar = {
      registerSchemesAsPrivileged(schemes) {
        registered.push([...schemes])
      },
    }
    registerAssetSchemePrivileges(registrar)
    expect(registered).toHaveLength(1)
    expect(registered[0]?.[0]?.scheme).toBe(ASSET_SCHEME)
    expect(registered[0]?.[0]?.privileges).toEqual(ASSET_PROTOCOL_PRIVILEGES)
  })

  it('registerAssetProtocolHandler 幂等（启动重试不会重复注册）', () => {
    let handleCount = 0
    const protocol = {
      handle(scheme: string, handler: (request: Request) => Response | Promise<Response>) {
        handleCount += 1
        void scheme
        void handler
      },
    }
    registerAssetProtocolHandler(protocol, userDataPath)
    registerAssetProtocolHandler(protocol, userDataPath)
    expect(handleCount).toBe(1)
  })
})
