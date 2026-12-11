/**
 * 便签正文的纯文本摘要工具（便签框条目、普通便签标题派生共用）。
 * 只做轻量 Markdown 标记剥离，不渲染 HTML。
 */

/** 第一行非空内容（去掉首尾空白）；正文全空返回空串。 */
export function firstNonEmptyLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  )
}

/** 去掉行首标题/列表标记与行内强调标记，得到可展示的纯文本。 */
export function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^#{1,3}\s+/, '')
    .replace(/^-\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
}

/** 正文摘要：第一行非空内容剥掉标记后截断；超长时补省略号。 */
export function noteSummary(bodyMd: string, maxLength = 80): string {
  const summary = stripInlineMarkdown(firstNonEmptyLine(bodyMd))
  if (summary.length <= maxLength) return summary
  return `${summary.slice(0, maxLength)}…`
}
