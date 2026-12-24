import type { SolarWindow } from './shanghaiSky'

/**
 * 从后向前绘制山体纵深切片。每层用纸白填充遮掉背面线段，
 * 保留山脊的遮挡关系。所有坐标均为 1000 × 480 画布单位。
 */
const clamp = (n: number) => Math.min(1, Math.max(0, n))

function peak(x: number, z: number, center: number, depth: number, width: number, height: number) {
  const v = (z - depth) / 72
  const u = (x - center - 42 * v) / width
  const ridge = Math.hypot(u, v * .87)
  return height * Math.pow(clamp(1 - ridge), 1.45)
}

function heightAt(x: number, z: number) {
  const bend = 13 * Math.sin(x * .031 + z * .09) + 9 * Math.sin(z * .14 - x * .018)
  const u = x + bend
  const high = Math.max(
    peak(u, z, 676, 26, 275, 221),
    peak(u, z, 801, 25, 218, 148),
    peak(u, z, 1020, 50, 360, 193),
    peak(u, z, 407, 17, 225, 115),
    peak(u, z, 235, 31, 250, 74),
  )
  const low = 39 * Math.sin(u * .008 + z * .065) + 21 * Math.cos(u * .017 - z * .104)
  const grain = 7 * Math.sin(x * .09 + z * .17) + 4 * Math.cos(x * .21 - z * .23) + 2 * Math.sin(x * .71 + z * .37)
  const slope = clamp((x - 62) / 430)
  return 383 - slope * 58 + 2.48 * z - high - slope * (grain + low * .56)
}

/** 逐行采样，节点失焦、计时和日期切换不重复计算。 */
export function terrainProfile() {
  const horizon = Array<number>(251).fill(480)
  const lines = Array.from({ length: 94 }, (_, i) => {
    let d = 'M0 500'
    for (let x = 0; x <= 1000; x += 4) {
      const y = Math.round(heightAt(x, i) * 2) / 2
      horizon[x / 4] = Math.min(horizon[x / 4]!, y)
      d += 'L' + x + ' ' + y
    }
    return d + 'V500Z'
  })
  // 用相同采样点裁剪天空。山体底部逐渐透明，不能靠填色遮挡日月。
  const sky = 'M0 0' + horizon.map((y, i) => 'L' + i * 4 + ' ' + y).join('') + 'V0Z'
  return { lines, sky }
}

function smooth(t: number) {
  const v = clamp(t)
  return v * v * (3 - 2 * v)
}

// 白天沿日出到日落的弧线移动。月亮是夜间的月相示意，不模拟真实月升月落。
export function skyAtMinute(minute: number, times: SolarWindow) {
  const { previousSunset, sunrise, sunset, nextSunrise } = times
  const daylightMinutes = Math.min(minute - sunrise, sunset - minute)
  const warmth = smooth(1 - daylightMinutes / 170)
  const beforeNoon = minute < (sunrise + sunset) / 2

  function orbit(start: number, end: number, height: number) {
    const angle = (clamp((minute - start) / (end - start)) - .5) * Math.PI
    const x = 670 + 216 * Math.sin(angle)
    const y = 314 - height * Math.cos(angle)
    return `translate(${x.toFixed(2)} ${y.toFixed(2)})`
  }
  return {
    sun: orbit(sunrise, sunset, 166),
    moon: beforeNoon ? orbit(previousSunset, sunrise, 176) : orbit(sunset, nextSunrise, 176),
    sunOpacity: smooth(daylightMinutes / 14),
    moonOpacity: smooth((18 - daylightMinutes) / 40),
    twilight: warmth * smooth(1 + daylightMinutes / 36),
    night: 1 - smooth((daylightMinutes + 44) / 88),
    sunTop: `hsl(${45 - 32 * warmth} 100% 51%)`,
    sunBase: `hsl(${47 - 21 * warmth} 100% 52%)`,
  }
}

// 将同半径网点合为一条路径，圆头零长度线段即一个点。日月共用静态网版。
function makeHalftone() {
  const bands = Array.from({ length: 32 }, (_, i) => {
    const distance = i / 31
    // 太阳在半径一半处仍保留约九成点径，月面从中心开始更早收细。
    return {
      path: '',
      sunDiameter: 2.72 - 2.3 * distance ** 3.35,
      moonDiameter: 2.72 - 2.3 * distance ** 1.45,
      opacity: 1 - distance ** 4,
    }
  })
  for (let row = -33; row <= 33; row++) {
    for (let col = -33; col <= 33; col++) {
      const distance = Math.hypot(col, row) * 3.2 / 106
      if (distance >= 1) continue
      const band = bands[Math.floor(distance * bands.length)]
      band.path += `M${(col * 3.2).toFixed(1)} ${(row * 3.2).toFixed(1)}h0`
    }
  }
  return bands
}

export const halftone = makeHalftone()

export function dayIndex(day: string) {
  const year = Number(day.slice(0, 4))
  const start = Date.UTC(year, 0, 1)
  const count = (Date.UTC(year + 1, 0, 1) - start) / 86400000
  const ordinal = 1 + (Date.parse(day) - start) / 86400000
  return { count, ordinal }
}
