import { describe, expect, it } from 'vitest'

import {
  RESOURCE_FILTERS,
  formatFileSize,
  linkKindLabel,
  linkedCountLabel,
  matchedInLabel,
  resourceDetailLine,
  resourceDomain,
  resourceKindLabel,
  splitSnippet,
} from '../../src/renderer/lib/resource'
import { makeResource } from './testDoubles'

describe('资源库纯函数：按 kind 取有效字段', () => {
  it('file：大小+媒体类型；缺失字段回退类型名', () => {
    expect(
      resourceDetailLine(
        makeResource({ kind: 'file', sizeBytes: 2048, mediaType: 'application/pdf', name: 'a.pdf' }),
      ),
    ).toBe('2.0 KB · application/pdf')
    expect(resourceDetailLine(makeResource({ kind: 'file', sizeBytes: null, mediaType: null }))).toBe(
      '文件',
    )
    expect(
      resourceDetailLine(makeResource({ kind: 'file', sizeBytes: 5 * 1024 * 1024, mediaType: null })),
    ).toBe('5.0 MB')
  })

  it('url：域名；非法/缺失回退类型名', () => {
    expect(resourceDomain('https://example.com/a/b')).toBe('example.com')
    expect(resourceDomain(null)).toBe('')
    expect(resourceDomain('not-url')).toBe('')
    expect(
      resourceDetailLine(
        makeResource({
          kind: 'url',
          sizeBytes: null,
          mediaType: null,
          canonicalUrl: 'https://example.com/a',
          docId: null,
        }),
      ),
    ).toBe('example.com')
    expect(
      resourceDetailLine(
        makeResource({ kind: 'url', sizeBytes: null, mediaType: null, canonicalUrl: null, docId: null }),
      ),
    ).toBe('网址')
  })

  it('markdown：显示类型；kind 标签/关联数/筛选列表', () => {
    const markdown = makeResource({
      kind: 'markdown',
      sizeBytes: null,
      mediaType: null,
      canonicalUrl: null,
      docId: 'doc-1',
    })
    expect(resourceDetailLine(markdown)).toBe('Markdown')
    expect(resourceKindLabel('file')).toBe('文件')
    expect(resourceKindLabel('url')).toBe('网址')
    expect(resourceKindLabel('markdown')).toBe('Markdown')
    expect(linkedCountLabel(0)).toBe('未关联')
    expect(linkedCountLabel(2)).toBe('关联 2 项')
    expect(RESOURCE_FILTERS.map((filter) => filter.value)).toEqual([
      'all',
      'file',
      'url',
      'markdown',
      'unlinked',
    ])
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(null)).toBe('')
  })
})

describe('资源库纯函数：搜索片段与引用类型', () => {
  it('«» 拆成可渲染高亮段，原文顺序不变、无 HTML', () => {
    expect(splitSnippet('第一章 «矩阵» 与 «坐标» 变换')).toEqual([
      { text: '第一章 ', highlight: false },
      { text: '矩阵', highlight: true },
      { text: ' 与 ', highlight: false },
      { text: '坐标', highlight: true },
      { text: ' 变换', highlight: false },
    ])
    expect(splitSnippet('没有标记')).toEqual([{ text: '没有标记', highlight: false }])
    expect(splitSnippet('«未闭合')).toEqual([{ text: '«未闭合', highlight: false }])
    expect(splitSnippet('')).toEqual([])
  })

  it('matchedIn 与引用类型文案', () => {
    expect(matchedInLabel('name')).toBe('名称命中')
    expect(matchedInLabel('content')).toBe('正文命中')
    expect(matchedInLabel('both')).toBe('名称与正文命中')
    expect(linkKindLabel('task')).toBe('任务')
    expect(linkKindLabel('child')).toBe('子任务')
    expect(linkKindLabel('repeat')).toBe('重复任务')
    expect(linkKindLabel('book')).toBe('便签本')
    expect(linkKindLabel('plain')).toBe('普通便签')
  })
})
