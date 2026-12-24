/** 分段线性时间轴。显示、点击、拖动和吸附使用同一换算。 */
export function createTimeAxis(compact: boolean, viewport = 540) {
  const height = compact ? viewport : 1440
  const night = compact ? height / 36 : 60
  // 总览仅压缩 0–4 点，余下空间留给白天，早晚其余时段维持原比例。
  const early = compact ? night * .75 : night
  const four = 4 * early
  const dawn = four + 4 * night
  const dusk = height - 4 * night
  const day = (dusk - dawn) / 12
  function y(minute: number): number {
    if (minute < 240) return minute * early / 60
    if (minute < 480) return four + (minute - 240) * night / 60
    if (minute < 1200) return dawn + (minute - 480) * day / 60
    return dusk + (minute - 1200) * night / 60
  }
  function minuteAt(offset: number, actualHeight: number): number {
    if (actualHeight <= 0) return 0
    const px = offset * height / actualHeight
    if (px < four) return px * 60 / early
    if (px < dawn) return 240 + (px - four) * 60 / night
    if (px < dusk) return 480 + (px - dawn) * 60 / day
    return 1200 + (px - dusk) * 60 / night
  }
  function style(start: number, end: number) {
    return { top: `${y(start) / height * 100}%`, height: `${(y(end) - y(start)) / height * 100}%` }
  }
  return { day, night, early, four, dawn, dusk, height, y, minuteAt, style }
}
