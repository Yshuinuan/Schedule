/**
 * 资源库内存实现（浏览器预览兜底；真实运行走 IPC）。
 * 文件导入无法在浏览器里弹系统选择器，因此 pickAndImport 返回空数组；
 * 网址与内存资源完整可测；关联计数按 resourceId+itemId 集合维护。
 */
import type {
  ImportedResourceDto,
  LinkResourceInput,
  ResourceDto,
  ResourceFilter,
  ResourceLinkDto,
  ResourceSearchHitDto,
} from '../../shared/api'
import { BoardDataError } from './errors'
import type { ResourceDataSource } from './ResourceDataSource'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function createMemoryResourceDataSource(): ResourceDataSource {
  let seq = 0
  const resources: ResourceDto[] = []
  const links = new Set<string>()
  const linkDetails = new Map<string, ResourceLinkDto>()

  function nextId(): string {
    seq += 1
    return `resource-${seq}`
  }

  function linkKey(resourceId: string, itemId: string): string {
    return `${resourceId}\u0000${itemId}`
  }

  function linksOf(resourceId: string): ResourceLinkDto[] {
    const prefix = `${resourceId}\u0000`
    return [...links]
      .filter((key) => key.startsWith(prefix))
      .map((key) => clone(linkDetails.get(key) ?? {
        itemId: key.slice(prefix.length),
        title: key.slice(prefix.length),
        kind: 'task',
        parentTitle: null,
        archived: false,
        cardDays: [],
      }))
  }

  function countLinks(resourceId: string): number {
    return linksOf(resourceId).length
  }

  function matches(resource: ResourceDto, input: { filter?: ResourceFilter; query?: string }): boolean {
    const filter = input.filter ?? 'all'
    if (filter === 'unlinked' && countLinks(resource.id) > 0) return false
    if (filter !== 'all' && filter !== 'unlinked' && resource.kind !== filter) return false
    const query = (input.query ?? '').trim().toLowerCase()
    if (query === '') return true
    return resource.name.toLowerCase().includes(query)
  }

  return {
    async pickAndImport(): Promise<ImportedResourceDto[]> {
      return []
    },

    async addUrl(input: { name: string; url: string }): Promise<ResourceDto> {
      const name = input.name.trim()
      if (name === '') throw new Error('名称不能为空')
      let parsed: URL
      try {
        parsed = new URL(input.url.trim())
      } catch {
        throw new Error('网址格式不合法，仅支持 http/https')
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('仅支持 http/https 网址')
      }
      const resource: ResourceDto = {
        id: nextId(),
        kind: 'url',
        name,
        sizeBytes: null,
        mediaType: null,
        canonicalUrl: parsed.toString(),
        docId: null,
        createdAt: new Date().toISOString(),
        linkedItemCount: 0,
      }
      resources.push(resource)
      return clone(resource)
    },

    async list(input: { filter?: ResourceFilter; query?: string }): Promise<ResourceDto[]> {
      return resources
        .filter((resource) => matches(resource, input))
        .map((resource) => clone({ ...resource, linkedItemCount: countLinks(resource.id) }))
    },

    async search(input: {
      query: string
      filter?: ResourceFilter
    }): Promise<ResourceSearchHitDto[]> {
      const query = input.query.trim().toLowerCase()
      if (query === '') return []
      return resources
        .filter((resource) => matches(resource, { filter: input.filter, query: input.query }))
        .map((resource) => ({
          resource: clone({ ...resource, linkedItemCount: countLinks(resource.id) }),
          snippet: '',
          matchedIn: 'name' as const,
        }))
    },

    async listLinks(input: { resourceId: string }): Promise<ResourceLinkDto[]> {
      return linksOf(input.resourceId)
    },

    async listForItem(input: { itemId: string }): Promise<ResourceDto[]> {
      const ids = new Set<string>()
      for (const key of links) {
        const [resourceId, itemId] = key.split('\u0000')
        if (itemId === input.itemId && resourceId !== undefined) ids.add(resourceId)
      }
      return resources
        .filter((resource) => ids.has(resource.id))
        .map((resource) => clone({ ...resource, linkedItemCount: countLinks(resource.id) }))
    },

    async export() {
      throw new Error('请使用桌面版导出资源')
    },
    async open(input: { resourceId: string }): Promise<void> {
      const resource = resources.find((entry) => entry.id === input.resourceId)
      if (!resource) throw new Error('资源不存在')
      if (resource.kind === 'markdown') {
        throw new BoardDataError({
          code: 'INVALID_INPUT',
          message: 'Markdown 文档请在全文窗查看',
          retryable: false,
        })
      }
      // 浏览器预览没有系统打开能力：只返回成功，真实运行走主进程。
    },

    async link(input: LinkResourceInput): Promise<void> {
      if (!resources.some((resource) => resource.id === input.resourceId)) {
        throw new Error('资源不存在')
      }
      const key = linkKey(input.resourceId, input.itemId)
      links.add(key)
      linkDetails.set(key, {
        itemId: input.itemId,
        title: input.itemId,
        kind: 'task',
        parentTitle: null,
        archived: false,
        cardDays: [],
      })
    },

    async unlink(input: LinkResourceInput): Promise<void> {
      const key = linkKey(input.resourceId, input.itemId)
      links.delete(key)
      linkDetails.delete(key)
    },

    async delete(input: { resourceId: string; expectedVersion?: number }): Promise<void> {
      const existing = resources.find((resource) => resource.id === input.resourceId)
      if (!existing) throw new Error('资源不存在')
      const resourceLinks = linksOf(input.resourceId)
      if (resourceLinks.length > 0) {
        throw new BoardDataError({
          code: 'REFERENCED',
          message: `还有 ${resourceLinks.length} 处引用，先解除关联再删除`,
          retryable: false,
          conflict: { links: resourceLinks, docCardDays: [], assetShared: false },
        })
      }
      const index = resources.indexOf(existing)
      resources.splice(index, 1)
      for (const key of [...links]) {
        if (key.startsWith(`${input.resourceId}\u0000`)) {
          links.delete(key)
          linkDetails.delete(key)
        }
      }
    },
  }
}
