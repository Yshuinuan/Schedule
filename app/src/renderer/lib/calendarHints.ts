import { SearchMoonPhase, SearchSunLongitude } from 'astronomy-engine'
import type { Day } from '../../shared/api'
import { addDays, isValidDay } from '../../shared/date'

const oneDay = 86400000
function beijingDate(instant: Date) {
  return new Date(instant.getTime() + 8 * 3600000).toISOString().slice(0, 10)
}

const terms = '小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至'.split(' ')
const termYears = new Map<number, Map<Day, string>>()

// 从小寒（黄经 285°）开始，每隔 15° 一个节气。每年只查一次。
export function solarTerms(year: number): ReadonlyMap<Day, string> {
  const cached = termYears.get(year)
  if (cached) return cached
  const dates = new Map<Day, string>()
  terms.forEach((name, i) => {
    const start = new Date(Date.UTC(year, Math.floor(i / 2), i % 2 ? 14 : 1))
    const instant = SearchSunLongitude((285 + 15 * i) % 360, start, 14)
    if (instant) dates.set(beijingDate(instant.date), name)
  })
  termYears.set(year, dates)
  return dates
}

const solar: Record<string, string> = {
  '01-01':'元旦', '03-08':'妇女节', '03-12':'植树节', '05-01':'劳动节', '05-04':'青年节',
  '06-01':'儿童节', '08-01':'建军节', '09-10':'教师节', '10-01':'国庆节',
}
const festivals: Record<string, [number, string][]> = {
  '1': [[1,'春节'], [15,'元宵节']], '5': [[5,'端午节']], '7': [[7,'七夕']],
  '8': [[15,'中秋节']], '9': [[9,'重阳节']], '12': [[8,'腊八节']],
}
const chineseMonth = new Intl.DateTimeFormat('en-US-u-ca-chinese', { month:'numeric', timeZone:'Asia/Shanghai' })
const lunarYears = new Map<number, Map<Day, string>>()

// 在月中读取农历月份，跳过闰月（如 6bis）。初一取朔时所在的北京时间日期。
// 2027 年 2 月 6 日 23:56 朔，直接读取 ICU 的农历日会错到次日。
function lunarFestivals(year: number) {
  const cached = lunarYears.get(year)
  if (cached) return cached
  const dates = new Map<Day, string>()
  let start = new Date(Date.UTC(year - 1, 10, 25))
  const end = Date.UTC(year + 1, 0, 1)
  while (start.getTime() < end) {
    const moon = SearchMoonPhase(0, start, 35)
    if (!moon || moon.date.getTime() >= end) break
    const first = beijingDate(moon.date)
    start = new Date(moon.date.getTime() + 10 * oneDay)
    const month = chineseMonth.format(start)
    if (month === '1') dates.set(addDays(first, -1), '除夕')
    for (const [d, label] of festivals[month] ?? []) dates.set(addDays(first, d - 1), label)
  }
  lunarYears.set(year, dates)
  return dates
}

export function calendarHint(day: Day): string {
  if (!isValidDay(day)) return ''
  const year = Number(day.slice(0, 4))
  return [solar[day.slice(5)], lunarFestivals(year).get(day), solarTerms(year).get(day)]
    .filter(Boolean).join(' · ')
}
