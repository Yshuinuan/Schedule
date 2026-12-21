import { Body, Illumination, MoonPhase, Observer, SearchRiseSet } from 'astronomy-engine'

// 上海市区，海平面、开阔地平线。以绝对分钟表示时刻，避免电脑切换时区时错日。
const observer = new Observer(31 + 14 / 60, 121 + 29 / 60, 0)
const offset = 8 * 60
const day = 1440

export function shanghaiMidnight(minute: number) {
  return Math.floor((minute + offset) / day) * day - offset
}

export function solarWindow(midnight: number) {
  function event(start: number, direction: 1 | -1) {
    const result = SearchRiseSet(Body.Sun, observer, direction, new Date(start * 60000), 1)
    // 上海全年都有日出日落。保留运行期保护，以免异常系统日期阻断白板。
    if (!result) return start + (direction === 1 ? 360 : 1080)
    return result.date.getTime() / 60000
  }
  return {
    previousSunset: event(midnight - day, -1),
    sunrise: event(midnight, 1),
    sunset: event(midnight, -1),
    nextSunrise: event(midnight + day, 1),
  }
}

export function shanghaiTime(minute: number) {
  const m = ((Math.round(minute) + offset) % day + day) % day
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
}

// 右侧外弧与投影椭圆围成亮面，越过满月后镜像。亮面面积占整圆的比例即照明率。
export function moonPath(fraction: number, waxing: boolean) {
  const radius = Math.abs(1 - 2 * fraction) * 82
  const outer = waxing ? 1 : 0
  const inner = fraction > .5 ? outer : 1 - outer
  return `M0 -82 A82 82 0 0 ${outer} 0 82 A${radius.toFixed(3)} 82 0 0 ${inner} 0 -82 Z`
}

export function lunarPhase(minute: number) {
  const instant = new Date(minute * 60000)
  const angle = MoonPhase(instant)
  const fraction = Illumination(Body.Moon, instant).phase_fraction
  const waxing = angle < 180
  let name: string
  if (angle < 6 || angle >= 354) name = '新月'
  else if (Math.abs(angle - 90) <= 6) name = '上弦月'
  else if (Math.abs(angle - 180) <= 6) name = '满月'
  else if (Math.abs(angle - 270) <= 6) name = '下弦月'
  else if (waxing) name = angle < 90 ? '娥眉月' : '盈凸月'
  else name = angle < 270 ? '亏凸月' : '残月'
  return { name, fraction, waxing, path: moonPath(fraction, waxing) }
}

export type SolarWindow = ReturnType<typeof solarWindow>
export type LunarPhase = ReturnType<typeof lunarPhase>
