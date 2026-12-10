import { describe, expect, it } from 'vitest'

import { escapeHtml, parseMarkdown, renderMarkdown } from '../../src/renderer/lib/markdown'

describe('Markdown 子集：支持的语法', () => {
  it('三级标题', () => {
    const html = renderMarkdown('# 一级标题\n## 二级标题\n### 三级标题')
    expect(html).toContain('<h1>一级标题</h1>')
    expect(html).toContain('<h2>二级标题</h2>')
    expect(html).toContain('<h3>三级标题</h3>')
  })

  it('粗体', () => {
    expect(renderMarkdown('这是**重点**内容')).toContain('<strong>重点</strong>')
  })

  it('斜体', () => {
    expect(renderMarkdown('这是*提示*内容')).toContain('<em>提示</em>')
  })

  it('无序列表', () => {
    const html = renderMarkdown('- 事项一\n- 事项二')
    expect(html).toBe('<ul><li>事项一</li><li>事项二</li></ul>')
  })

  it('删除线', () => {
    expect(renderMarkdown('~~旧内容~~')).toContain('<del>旧内容</del>')
  })

  it('行内语法可混排', () => {
    const html = renderMarkdown('**重点**和*提示*与~~旧~~')
    expect(html).toContain('<strong>重点</strong>')
    expect(html).toContain('<em>提示</em>')
    expect(html).toContain('<del>旧</del>')
  })

  it('标题里可以带行内语法', () => {
    expect(renderMarkdown('# **粗标题**')).toContain('<h1><strong>粗标题</strong></h1>')
  })

  it('普通段落保留换行', () => {
    expect(renderMarkdown('第一行\n第二行')).toBe('<p>第一行<br>第二行</p>')
  })
})

describe('Markdown 子集：不支持的语法不被渲染成结构', () => {
  it('表格按普通文字显示，不生成 table', () => {
    const html = renderMarkdown('| 姓名 | 分数 |\n| --- | --- |\n| 小明 | 90 |')
    expect(html).not.toContain('<table>')
    expect(html).not.toContain('<td>')
    expect(html).toContain('| 姓名 | 分数 |')
  })

  it('代码块按普通文字显示，不生成 pre/code', () => {
    const html = renderMarkdown('```\nconst a = 1\n```')
    expect(html).not.toContain('<pre>')
    expect(html).not.toContain('<code>')
    expect(html).toContain('const a = 1')
  })

  it('围栏里的标题/列表符号不当作结构', () => {
    const html = renderMarkdown('```\n# 不是标题\n- 不是列表\n```')
    expect(html).not.toContain('<h1>')
    expect(html).not.toContain('<ul>')
    expect(html).toContain('# 不是标题')
  })

  it('图片语法按普通文字显示', () => {
    const html = renderMarkdown('![图](a.png)')
    expect(html).not.toContain('<img')
    expect(html).toContain('![图](a.png)')
  })
})

describe('Markdown 安全', () => {
  it('正文里的 HTML 标签被转义', () => {
    const html = renderMarkdown('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('escapeHtml 覆盖五类字符', () => {
    expect(escapeHtml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;')
  })
})

describe('parseMarkdown 块结构', () => {
  it('标题、列表、段落各自成块', () => {
    const blocks = parseMarkdown('# 标题\n- 项\n正文')
    expect(blocks.map((block) => block.kind)).toEqual(['heading', 'list', 'paragraph'])
  })

  it('空正文得到空块列表', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('   \n  ')).toEqual([])
  })
})
