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
} from '../../shared/api'
import type { ResourceDataSource } from './ResourceDataSource'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function createMemoryResourceDataSource(): ResourceDataSource {
  let seq = 0
  const resources: ResourceDto[] = []
  const links = new Set<string>()

  function nextId(): string {
    seq += 1
    return `resource-${seq}`
  }

  function linkKey(resourceId: string, itemId: string): string {
    return `${resourceId}\u0000${itemId}`
  }

  function countLinks(resourceId: string): number {
    let count = 0
    for (const key of links) {
      if (key.startsWith(`${resourceId}\u0000`)) count += 1
    }
    return count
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

    async link(input: LinkResourceInput): Promise<void> {
      if (!resources.some((resource) => resource.id === input.resourceId)) {
        throw new Error('资源不存在')
      }
      links.add(linkKey(input.resourceId, input.itemId))
    },

    async unlink(input: LinkResourceInput): Promise<void> {
      links.delete(linkKey(input.resourceId, input.itemId))
    },
  }
}
