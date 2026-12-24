import { defaultPeriods, type Period } from '../../shared/courses'

export function readPeriods(): Period[] {
  try {
    const saved = JSON.parse(localStorage.getItem('course.periods') ?? 'null')
    if (Array.isArray(saved) && saved.length === 13 &&
        saved.every(p => typeof p?.start === 'string' && typeof p?.end === 'string')) return saved
  } catch { /* 使用默认作息 */ }
  return defaultPeriods.map(p => ({ ...p }))
}
