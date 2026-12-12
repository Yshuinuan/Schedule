/**
 * 资源库展示纯函数：按 kind 取有效字段，不假设三类字段都存在。
 * `linkedItemCount` 是列表快照里的总数（含归档事项）。
 */
import type { ResourceDto, ResourceFilter, ResourceKind } from '../../shared/api'
export const RESOURCE_FILTERS: ReadonlyArray<{ value: ResourceFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'file', label: '文件' },
  { value: 'url', label: '网址' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'unlinked', label: '未关联' },
]

export function resourceKindLabel(kind: ResourceKind): string {
  if (kind === 'file') return '文件'
  if (kind === 'url') return '网址'
  return 'Markdown'
}

/** 文件大小：B/KB/MB 一位小数；无效返回空串。 */
export function formatFileSize(sizeBytes: number | null): string {
  if (sizeBytes === null || !Number.isFinite(sizeBytes) || sizeBytes < 0) return ''
  if (sizeBytes < 1024) return `${Math.round(sizeBytes)} B`
  const kb = sizeBytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`
}

/** 网址域名：非法或缺失返回空串（不要假设 canonicalUrl 一定存在）。 */
export function resourceDomain(canonicalUrl: string | null): string {
  if (canonicalUrl === null || canonicalUrl.trim() === '') return ''
  try {
    return new URL(canonicalUrl).host
  } catch {
    return ''
  }
}

/**
 * 列表行副标题：按 kind 只取存在的字段。
 * file → 大小 + 媒体类型；url → 域名；markdown → 「Markdown 文档」。
 * 字段缺失时回退到类型名，不显示 null/undefined。
 */
export function resourceDetailLine(resource: ResourceDto): string {
  if (resource.kind === 'file') {
    const size = formatFileSize(resource.sizeBytes)
    const media = resource.mediaType === null ? '' : resource.mediaType
    const parts = [size, media].filter((part) => part !== '')
    return parts.length > 0 ? parts.join(' · ') : resourceKindLabel(resource.kind)
  }
  if (resource.kind === 'url') {
    const domain = resourceDomain(resource.canonicalUrl)
    return domain === '' ? resourceKindLabel(resource.kind) : domain
  }
  return resourceKindLabel(resource.kind)
}

/** 关联数文案：`未关联` / `关联 2 项`。 */
export function linkedCountLabel(count: number): string {
  return count > 0 ? `关联 ${count} 项` : '未关联'
}

export interface SnippetSegment {
  text: string
  highlight: boolean
}

/**
 * 把主进程生成的高亮片段拆成可安全渲染的段落：
 * `«命中词»` → highlight 段，其余按原文；不生成 HTML、不二次做归一化。
 */
export function splitSnippet(snippet: string): SnippetSegment[] {
  const segments: SnippetSegment[] = []
  let cursor = 0
  while (cursor < snippet.length) {
    const start = snippet.indexOf('«', cursor)
    if (start === -1) {
      segments.push({ text: snippet.slice(cursor), highlight: false })
      break
    }
    if (start > cursor) segments.push({ text: snippet.slice(cursor, start), highlight: false })
    const end = snippet.indexOf('»', start + 1)
    if (end === -1) {
      segments.push({ text: snippet.slice(start), highlight: false })
      break
    }
    segments.push({ text: snippet.slice(start + 1, end), highlight: true })
    cursor = end + 1
  }
  return segments.filter((segment) => segment.text !== '')
}

/** 命中位置文案（服务端 matchedIn，仅展示）。 */
export function matchedInLabel(matchedIn: 'name' | 'content' | 'both'): string {
  if (matchedIn === 'name') return '名称命中'
  if (matchedIn === 'content') return '正文命中'
  return '名称与正文命中'
}

/** 资源引用类型文案（含归档事项）。 */
export function linkKindLabel(kind: string): string {
  switch (kind) {
    case 'task':
      return '任务'
    case 'child':
      return '子任务'
    case 'repeat':
      return '重复任务'
    case 'book':
      return '便签本'
    case 'plain':
      return '普通便签'
    default:
      return kind
  }
}
