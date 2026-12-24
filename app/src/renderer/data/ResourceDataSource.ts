/** 资源库数据源端口（D-005：页面/store 只依赖接口，不出现 IPC）。 */
import type {
  ImportedResourceDto,
  LinkResourceInput,
  ResourceDto,
  ResourceFilter,
  ResourceLinkDto,
  ResourceSearchHitDto,
} from '../../shared/api'

export interface ResourceDataSource {
  /** 主进程弹系统选择器，可多选；renderer 不传路径。 */
  pickAndImport(): Promise<ImportedResourceDto[]>
  /** 添加网址（仅 http/https 在数据层再校验一次）。 */
  addUrl(input: { name: string; url: string }): Promise<ResourceDto>
  /** 资源列表：filter/query 可选。 */
  list(input: { filter?: ResourceFilter; query?: string }): Promise<ResourceDto[]>
  /** 搜索：服务端已完成归一化与排序；renderer 直接按返回顺序渲染。 */
  search(input: { query: string; filter?: ResourceFilter }): Promise<ResourceSearchHitDto[]>
  /** 列出资源的全部引用（含归档事项与文档卡），供删除前核对/解除。 */
  listLinks(input: { resourceId: string }): Promise<ResourceLinkDto[]>
  /** 某事项关联的全部资源（卡上计数与详情资源区用）。 */
  listForItem(input: { itemId: string }): Promise<ResourceDto[]>
  /** 交给系统打开：file 打开库内副本，url 用浏览器；markdown 不支持。 */
  open(input: { resourceId: string }): Promise<void>
  export(input: { resourceId: string }): Promise<boolean>
  /** 关联到事项（已关联时幂等）。 */
  link(input: LinkResourceInput): Promise<void>
  /** 解除关联（未关联时幂等）。 */
  unlink(input: LinkResourceInput): Promise<void>
  /** 删除资源：仅零引用成功；有引用时 reject BoardDataError(code=REFERENCED, conflict=影响清单)。 */
  delete(input: { resourceId: string; expectedVersion?: number }): Promise<void>
}
