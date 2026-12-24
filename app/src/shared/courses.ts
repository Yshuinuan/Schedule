import { z } from 'zod'
import { addDays, isValidDay } from './date'

export const courseInfoSchema = z.object({
  week: z.number().int().min(1).max(53),
  teacher: z.string().trim().max(200),
  location: z.string().trim().max(200),
})
export type CourseInfo = z.infer<typeof courseInfoSchema>
export interface CourseDraft {
  title: string
  weekday: number
  weeks: string
  first: number
  last: number
  start: string
  end: string
  location: string
  teacher: string
}

export interface Period { start: string; end: string }
export const defaultPeriods: Period[] = [
  '08:00-08:45','08:45-09:30','09:45-10:30','10:30-11:15',
  '12:40-13:25','13:25-14:10','14:25-15:10','15:10-15:55',
  '17:00-17:45','17:45-18:30','18:45-20:15','-','-',
].map(pair => ({ start: pair.split('-')[0], end: pair.split('-')[1] }))

export const draftSchema = z.object({
  title: z.string().max(200), teacher: z.string().max(200), location: z.string().max(200),
  weeks: z.string().max(200), weekday: z.number().int().min(0).max(7),
  first: z.number().int().min(0).max(30), last: z.number().int().min(0).max(30),
  start: z.string().max(5), end: z.string().max(5),
})
export const previewSchema = z.object({ monday: z.string().max(10), courses: z.array(draftSchema).min(1).max(100) })
const time = /^([01]\d|2[0-3]):[0-5]\d$/
export const courseImportSchema = z.object({
  monday: z.string().refine(v => isValidDay(v) && new Date(v + 'T00:00:00Z').getUTCDay() === 1, '请选择第一周的周一'),
  rows: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    teacher: courseInfoSchema.shape.teacher,
    location: courseInfoSchema.shape.location,
    weekday: z.number().int().min(1).max(7),
    weeks: z.string().max(200),
    start: z.string().regex(time),
    end: z.string().regex(time),
  })).min(1).max(100),
})
export type CourseImport = z.infer<typeof courseImportSchema>
export interface CourseResult { inserted: number; skipped: number; firstDay: string }
export function parseWeeks(raw: string): number[] {
  const normalized = raw.normalize('NFKC').replace(/[第周()\s]/g, '').replace(/[～~至—–]/g, '-')
  const weeks = new Set<number>()
  for (const segment of normalized.split(/[,、;]/)) {
    const match = /^(\d{1,2})(?:-(\d{1,2}))?([单双]?)$/.exec(segment)
    if (!match) return []
    const start = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (start < 1 || end > 53 || end < start) return []
    let valid = false
    for (let w = start; w <= end; w++) {
      if (match[3] && (w % 2 === 1 ? '单' : '双') !== match[3]) continue
      weeks.add(w)
      valid = true
    }
    if (!valid) return []
  }
  return [...weeks].sort((a, b) => a - b)
}

export function resolveCourse(draft: CourseDraft, periods: Period[]): CourseImport['rows'][number] {
  const { title, teacher, location, weekday, weeks, first, last } = draft
  const byPeriod = !draft.start && !draft.end && first > 0 && last >= first
  return {
    title: title.trim(), teacher: teacher.trim(), location: location.trim(), weekday, weeks,
    start: byPeriod ? periods[first - 1]?.start ?? '' : draft.start,
    end: byPeriod ? periods[last - 1]?.end ?? '' : draft.end,
  }
}

export function expandCourse(monday: string, row: CourseImport['rows'][number]) {
  const weeks = parseWeeks(row.weeks)
  if (!weeks.length || !row.title.trim() || !Number.isInteger(row.weekday) || row.weekday < 1 || row.weekday > 7 ||
    !time.test(row.start) || !time.test(row.end) || row.start >= row.end || !isValidDay(monday) ||
    new Date(monday + 'T00:00:00Z').getUTCDay() !== 1) return []
  return weeks.map(week => {
    const eventDay = addDays(monday, (week - 1) * 7 + row.weekday - 1)
    return {
      eventDay, title: row.title.trim(), startLocal: eventDay + 'T' + row.start, endLocal: eventDay + 'T' + row.end,
      course: { week, teacher: row.teacher.trim(), location: row.location.trim() },
    }
  })
}

export interface CourseRequest { image?: string; instruction?: string }
export interface CoursePreview { monday: string; courses: CourseDraft[] }
