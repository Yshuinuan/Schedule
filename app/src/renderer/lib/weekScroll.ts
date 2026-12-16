/** 一次会话内按周一保存视口，0 也是有效的用户选择。 */
export function createWeekScroll() {
  const positions = new Map<string, number>()
  return {
    save(week: string, top: number) {
      positions.set(week, top)
    },
    resolve(week: string, minute: number | null, height: number, hour: number) {
      if (height <= 0 || hour <= 0) return null
      const initial = minute === null ? 8 * hour : minute * hour / 60 - height / 3
      return Math.max(0, Math.min(positions.get(week) ?? initial, 24 * hour - height))
    },
  }
}
