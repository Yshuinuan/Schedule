/** 资源库数据源端口（D-005：页面/store 只依赖接口，不出现 IPC）。 */
import type {
  ImportedResourceDto,
  LinkResourceInput,
  ResourceDto,
  ResourceFilter,
} from '../../shared/api'

export interface ResourceDataSource {
  /** 主进程弹系统选择器，可多选；renderer 不传路径。 */
  pickAndImport(): Promise<ImportedResourceDto[]>
  /** 添加网址（仅 http/https 在数据层再校验一次）。 */
  addUrl(input: { name: string; url: string }): Promise<ResourceDto>
  /** 资源列表：filter/query 可选。 */
  list(input: { filter?: ResourceFilter; query?: string }): Promise<ResourceDto[]>
  /** 关联到事项（已关联时幂等）。 */
  link(input: LinkResourceInput): Promise<void>
  /** 解除关联（未关联时幂等）。 */
  unlink(input: LinkResourceInput): Promise<void>
}
