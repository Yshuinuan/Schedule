/**
 * 资源检索文本处理（唯一口径）：
 * - `foldForSearch`：NFKC + 大小写折叠（名称匹配、URL/名称比较）。
 * - `segmentSearchTokens`：把文本切成 FTS5 词元——**连续 CJK 按二元组切**（单字段落保留原字）、
 *   拉丁字母/数字按连续段保留；其余字符作分隔符。FTS5 的 unicode61 不切中文，
 *   所以索引写入与查询必须共用本函数（写：空格连接；查：空格 + AND）。
 * - `makeSnippet`：≤120 字的命中片段，命中词用 «» 包裹，过长两端加 …。
 */

const CJK_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const LATIN_OR_DIGIT_PATTERN = /[a-z0-9]/

/** NFKC + 小写折叠（检索口径：全角/大小写不敏感）。 */
export function foldForSearch(text: string): string {
  return text.normalize('NFKC').toLowerCase()
}

/**
 * 切分检索词元（写入索引与查询共用）：
 * - 连续 CJK：长度 ≥2 时输出全部相邻二元组；长度 1 输出该单字；
 * - 拉丁/数字连续段：输出小写整词；
 * - 其余字符（空白、标点、符号）作分隔。
 */
export function segmentSearchTokens(text: string): string[] {
  const folded = foldForSearch(text)
  const tokens: string[] = []
  let latinRun = ''
  let cjkRun: string[] = []

  const flushLatin = (): void => {
    if (latinRun.length > 0) {
      tokens.push(latinRun)
      latinRun = ''
    }
  }
  const flushCjk = (): void => {
    if (cjkRun.length === 1) {
      tokens.push(cjkRun[0])
    } else {
      for (let index = 0; index + 1 < cjkRun.length; index += 1) {
        tokens.push(cjkRun[index] + cjkRun[index + 1])
      }
    }
    cjkRun = []
  }

  for (const char of folded) {
    if (CJK_PATTERN.test(char)) {
      flushLatin()
      cjkRun.push(char)
      continue
    }
    if (LATIN_OR_DIGIT_PATTERN.test(char)) {
      flushCjk()
      latinRun += char
      continue
    }
    flushLatin()
    flushCjk()
  }
  flushLatin()
  flushCjk()
  return tokens
}

/** 写入 FTS5 的文本：词元用空格连接（空文本 → 空串）。 */
export function toFtsText(text: string): string {
  return segmentSearchTokens(text).join(' ')
}

/** 查询串转 FTS5 MATCH 表达式：去重后逐词加引号并以 AND 连接；无词元返回 null。 */
export function toFtsMatchQuery(query: string): string | null {
  const tokens = [...new Set(segmentSearchTokens(query))]
  if (tokens.length === 0) return null
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(' AND ')
}

/** 折叠文本并保留「折叠后字符 → 原文下标」映射（snippet 定位用）。 */
export function foldWithIndexMap(text: string): { readonly folded: string; readonly map: number[] } {
  let folded = ''
  const map: number[] = []
  let originalIndex = 0
  for (const char of text) {
    const foldedChar = char.normalize('NFKC').toLowerCase()
    for (const part of foldedChar) {
      folded += part
      map.push(originalIndex)
    }
    originalIndex += char.length
  }
  return { folded, map }
}

/** 中文二元组集合（CJK 相似度用；拉丁词不参与）。 */
export function cjkBigramSet(text: string): Set<string> {
  const bigrams = new Set<string>()
  for (const token of segmentSearchTokens(text)) {
    if (token.length === 2 && [...token].every((char) => CJK_PATTERN.test(char))) {
      bigrams.add(token)
    }
  }
  return bigrams
}

/** 二元组相似度（Dice 系数，0–1）。 */
export function bigramSimilarity(left: string, right: string): number {
  const leftSet = cjkBigramSet(left)
  const rightSet = cjkBigramSet(right)
  if (leftSet.size === 0 || rightSet.size === 0) return 0
  let intersection = 0
  for (const bigram of leftSet) {
    if (rightSet.has(bigram)) intersection += 1
  }
  return (2 * intersection) / (leftSet.size + rightSet.size)
}

const SNIPPET_MAX_LENGTH = 120

function truncatePlain(text: string, maxLength: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim()
  if (singleLine.length <= maxLength) return singleLine
  return `${singleLine.slice(0, maxLength - 1)}…`
}

/**
 * 生成命中片段：≤120 字；命中词（NFKC/大小写不敏感地定位）用 «» 包裹；
 * 截断时两端加 …。无命中词时退化为截断的纯文本。
 */
export function makeSnippet(text: string, query: string, maxLength = SNIPPET_MAX_LENGTH): string {
  const normalized = text.replace(/\s+/g, ' ')
  const foldedQuery = foldForSearch(query.trim())
  if (foldedQuery.length === 0) return truncatePlain(normalized, maxLength)

  const target = foldWithIndexMap(normalized)
  const hitIndex = target.folded.indexOf(foldedQuery)
  if (hitIndex < 0) return truncatePlain(normalized, maxLength)

  const hitStart = target.map[hitIndex]
  const hitEnd = target.map[Math.min(hitIndex + foldedQuery.length - 1, target.map.length - 1)] + 1
  // 预留 «»（2）+ 两端省略号（2）与安全余量。
  const windowLength = Math.max(20, maxLength - 20)
  let start = Math.max(0, hitStart - Math.floor((windowLength - (hitEnd - hitStart)) / 2))
  if (start + windowLength > normalized.length) {
    start = Math.max(0, normalized.length - windowLength)
  }
  const end = Math.min(normalized.length, start + windowLength)
  let snippet = normalized.slice(start, end)

  // 在窗口内定位命中词并用 «» 包裹（一次即可，保证长度可控）。
  const windowFold = foldWithIndexMap(snippet)
  const localHit = windowFold.folded.indexOf(foldedQuery)
  if (localHit >= 0) {
    const localStart = windowFold.map[localHit]
    const localEnd =
      windowFold.map[Math.min(localHit + foldedQuery.length - 1, windowFold.map.length - 1)] + 1
    snippet = `${snippet.slice(0, localStart)}«${snippet.slice(localStart, localEnd)}»${snippet.slice(localEnd)}`
  }
  if (start > 0) snippet = `…${snippet}`
  if (end < normalized.length) snippet = `${snippet}…`

  if (snippet.length <= maxLength) return snippet
  // 极端情况下按字符截断（保持«»配对优先，必要时去掉尾部标记）。
  const wrapped = snippet.slice(0, maxLength)
  return wrapped.endsWith('«') ? wrapped.slice(0, -1) : wrapped
}
