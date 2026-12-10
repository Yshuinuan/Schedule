/**
 * 普通便签的轻量 Markdown 子集（视觉 04.2）。
 *
 * 支持：`#`/`##`/`###` 标题、`**粗体**`、`*斜体*`、`- 无序列表`、`~~删除线~~`。
 * 不支持表格、代码块、图片：这些写法按普通文字原样显示，不生成 `<table>`/`<pre>`/`<code>`。
 *
 * 实现上先把原文 HTML 转义，再套受限的标签，避免便签正文注入标记。
 */

export type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; html: string }
  | { kind: 'paragraph'; html: string }
  | { kind: 'list'; items: string[] }

const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPE_MAP[char] ?? char)
}

/** 行内语法：先转义，再套粗体、斜体、删除线。 */
export function renderInline(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
}

const HEADING_PATTERN = /^(#{1,3})\s+(.*)$/
const LIST_PATTERN = /^\s*-\s+(.*)$/
const FENCE_PATTERN = /^\s*```/

/**
 * 把正文切成块。代码围栏内的内容整体当作普通段落，避免其中的 `#`、`-` 被当成结构。
 */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const text = String(source ?? '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const blocks: MarkdownBlock[] = []

  let paragraph: string[] = []
  let list: string[] = []
  let fence: string[] = []
  let inFence = false

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    blocks.push({ kind: 'paragraph', html: paragraph.map(renderInline).join('<br>') })
    paragraph = []
  }
  const flushList = (): void => {
    if (list.length === 0) return
    blocks.push({ kind: 'list', items: list.map(renderInline) })
    list = []
  }

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '')
    if (FENCE_PATTERN.test(line)) {
      if (inFence) {
        blocks.push({ kind: 'paragraph', html: fence.map(renderInline).join('<br>') })
        fence = []
        inFence = false
      } else {
        flushList()
        flushParagraph()
        inFence = true
      }
      continue
    }
    if (inFence) {
      fence.push(line)
      continue
    }
    const heading = HEADING_PATTERN.exec(line)
    if (heading) {
      flushList()
      flushParagraph()
      const level = heading[1].length as 1 | 2 | 3
      blocks.push({ kind: 'heading', level, html: renderInline(heading[2]) })
      continue
    }
    const listItem = LIST_PATTERN.exec(line)
    if (listItem) {
      flushParagraph()
      list.push(listItem[1])
      continue
    }
    if (line.trim() === '') {
      flushList()
      flushParagraph()
      continue
    }
    flushList()
    paragraph.push(line)
  }

  if (inFence && fence.length > 0) {
    blocks.push({ kind: 'paragraph', html: fence.map(renderInline).join('<br>') })
  }
  flushList()
  flushParagraph()
  return blocks
}

/** 渲染为可直接写入便签正文的 HTML 字符串（标签只来自本文件的固定集合）。 */
export function renderMarkdown(source: string): string {
  return parseMarkdown(source)
    .map((block) => {
      if (block.kind === 'heading') return `<h${block.level}>${block.html}</h${block.level}>`
      if (block.kind === 'list') {
        return `<ul>${block.items.map((item) => `<li>${item}</li>`).join('')}</ul>`
      }
      return `<p>${block.html}</p>`
    })
    .join('')
}
