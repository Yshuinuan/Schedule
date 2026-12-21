/** 分段线性时间轴。显示、点击、拖动和吸附使用同一换算。 */
export function createTimeAxis(compact: boolean, viewport = 540) {
  const day = compact ? viewport / 18 : 60
  const night = compact ? day / 2 : 60
  const dawn = 8 * night
  const dusk = dawn + 12 * day
  const height = dusk + 4 * night
  function y(minute: number): number {
    if (minute < 480) return minute * night / 60
    if (minute < 1200) return dawn + (minute - 480) * day / 60
    return dusk + (minute - 1200) * night / 60
  }
  function minuteAt(offset: number, actualHeight: number): number {
    if (actualHeight <= 0) return 0
    const px = offset * height / actualHeight
    if (px < dawn) return px * 60 / night
    if (px < dusk) return 480 + (px - dawn) * 60 / day
    return 1200 + (px - dusk) * 60 / night
  }
  function style(start: number, end: number) {
    return { top: `${y(start) / height * 100}%`, height: `${(y(end) - y(start)) / height * 100}%` }
  }
  return { day, night, dawn, dusk, height, y, minuteAt, style }
}
