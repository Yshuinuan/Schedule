/** 装饰数据源的内存兜底（浏览器预览；单测注入 fake）。 */
import type { Day, DecorEntryDto, DecorInput, PickedImageDto } from '../../shared/api'
import { isValidDay } from '../../shared/date'
import type { DecorDataSource } from './DecorDataSource'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function createMemoryDecorDataSource(): DecorDataSource {
  const versions: { effectiveDay: Day; entries: DecorEntryDto[] }[] = []
  const assets = new Map<string, { url: string; width: number | null; height: number | null }>()

  return {
    async list(day: Day): Promise<DecorEntryDto[]> {
      if (!isValidDay(day)) throw new Error('日期不合法')
      const matched = versions
        .filter((version) => version.effectiveDay <= day)
        .sort((a, b) => (a.effectiveDay < b.effectiveDay ? 1 : -1))
      return clone(matched[0]?.entries ?? [])
    },
    async pickImage(): Promise<PickedImageDto> {
      // 浏览器预览没有原生选择器：返回一张内置占位图副本（只用于布局预览）。
      const assetId = `asset-${assets.size + 1}`
      const storageKey = `${'b'.repeat(64)}.png`
      const url = `asset://${storageKey}`
      assets.set(assetId, { url, width: 1200, height: 800 })
      return {
        assetId,
        storageKey,
        url,
        width: 1200,
        height: 800,
      }
    },
    async saveToday(entries: DecorInput[]): Promise<DecorEntryDto[]> {
      const saved: DecorEntryDto[] = entries.map((entry, index) => ({
        decorId: entry.decorId,
        assetId: entry.assetId,
        url: assets.get(entry.assetId)?.url ?? `asset://${'b'.repeat(64)}.png`,
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
        zOrder: index,
      }))
      versions.push({ effectiveDay: new Date().toISOString().slice(0, 10), entries: saved })
      return clone(saved)
    },
  }
}
