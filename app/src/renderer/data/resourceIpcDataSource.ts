/** 资源库数据源的 IPC 实现。 */
import type {
  AppApi,
  ImportedResourceDto,
  LinkResourceInput,
  ResourceDto,
  ResourceFilter,
  ResourceLinkDto,
  ResourceSearchHitDto,
} from '../../shared/api'
import { unwrapResult } from './ipcDataSource'
import type { ResourceDataSource } from './ResourceDataSource'

export function createIpcResourceDataSource(api: AppApi): ResourceDataSource {
  return {
    async pickAndImport(): Promise<ImportedResourceDto[]> {
      return unwrapResult(await api.resource.pickAndImport())
    },
    async addUrl(input: { name: string; url: string }): Promise<ResourceDto> {
      return unwrapResult(await api.resource.addUrl(input))
    },
    async list(input: { filter?: ResourceFilter; query?: string }): Promise<ResourceDto[]> {
      return unwrapResult(await api.resource.list(input))
    },
    async search(input: {
      query: string
      filter?: ResourceFilter
    }): Promise<ResourceSearchHitDto[]> {
      return unwrapResult(await api.resource.search(input))
    },
    async listLinks(input: { resourceId: string }): Promise<ResourceLinkDto[]> {
      return unwrapResult(await api.resource.listLinks(input))
    },
    async listForItem(input: { itemId: string }): Promise<ResourceDto[]> {
      return unwrapResult(await api.resource.listForItem(input))
    },
    async open(input: { resourceId: string }): Promise<void> {
      return unwrapResult(await api.resource.open(input))
    },
    async export(input) {
      return unwrapResult(await api.resource.export(input))
    },
    async link(input: LinkResourceInput): Promise<void> {
      return unwrapResult(await api.resource.link(input))
    },
    async unlink(input: LinkResourceInput): Promise<void> {
      return unwrapResult(await api.resource.unlink(input))
    },
    async delete(input: { resourceId: string; expectedVersion?: number }): Promise<void> {
      return unwrapResult(await api.resource.delete(input))
    },
  }
}
