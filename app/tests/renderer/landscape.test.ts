import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import BoardLandscape from '../../src/renderer/components/BoardLandscape.vue'
import { dayIndex, skyAtMinute } from '../../src/renderer/lib/landscape'

import { lunarPhase, moonPath, shanghaiMidnight, shanghaiTime, solarWindow } from '../../src/renderer/lib/shanghaiSky'

const local = (date: string) => Date.parse(date + ':00+08:00') / 60000

describe('山景日期刻度', () => {
  it.each([
    ['2026-01-01', 1, 365],
    ['2026-12-31', 365, 365],
    ['2028-02-29', 60, 366],
    ['2028-12-31', 366, 366],
    ['2029-01-01', 1, 365],
  ] as const)('按所选日期 %s 计算年内天数，跨年重置', (day, ordinal, count) => {
    expect(dayIndex(day)).toEqual({ ordinal, count })
  })
})

describe('上海日出与日落', () => {
  // 参考 timeanddate 上海 2026 年 6 月和 12 月的日出日落表。
  it.each([
    ['2026-06-21', '04:50', '19:01'],
    ['2026-12-21', '06:48', '16:55'],
  ])('%s 日出日落与参考值相差不超过一分钟', (day, rise, set) => {
    const times = solarWindow(local(day + 'T00:00'))
    expect(Math.abs(times.sunrise - local(day + 'T' + rise))).toBeLessThan(1)
    expect(Math.abs(times.sunset - local(day + 'T' + set))).toBeLessThan(1)
    expect(shanghaiTime(times.sunrise)).toBe(rise)
    expect(skyAtMinute(times.sunrise - 1, times).sunOpacity).toBe(0)
    expect(skyAtMinute(times.sunrise + 15, times).sunOpacity).toBe(1)
    expect(skyAtMinute(times.sunset + 1, times).sunOpacity).toBe(0)
    expect(skyAtMinute((times.sunrise + times.sunset) / 2, times).sun).toBe('translate(670.00 148.00)')
    expect(skyAtMinute(times.sunrise + 60, times).sunTop).toBe(skyAtMinute(times.sunset - 60, times).sunTop)
  })

  it('相同的上海时间在夏季是白昼，冬季是夜晚', () => {
    function sky(day: string) {
      const minute = local(day + 'T18:30')
      return skyAtMinute(minute, solarWindow(shanghaiMidnight(minute)))
    }
    expect(sky('2026-06-21').sunOpacity).toBe(1)
    expect(sky('2026-12-21').night).toBe(1)
  })

  it('上海零点切换日历日，前后使用相同的一段月亮轨迹', () => {
    const midnight = local('2027-01-01T00:00')
    expect(shanghaiMidnight(midnight - 1)).toBe(midnight - 1440)
    expect(shanghaiMidnight(midnight + 1439)).toBe(midnight)
    const yesterday = solarWindow(midnight - 1440)
    const today = solarWindow(midnight)
    expect(skyAtMinute(midnight, yesterday).moon).toBe(skyAtMinute(midnight, today).moon)
  })
})

describe('按当前时刻绘制月面', () => {
  // 香港天文台 2026 年 12 月历，与上海同为 UTC+8。
  it.each([
    ['2026-12-09T08:52', '新月', 0],
    ['2026-12-17T13:43', '上弦月', .5],
    ['2026-12-24T09:28', '满月', 1],
    ['2026-12-31T03:00', '下弦月', .5],
  ] as const)('%s 为%s', (when, name, fraction) => {
    const moon = lunarPhase(local(when))
    expect(moon.name).toBe(name)
    expect(Math.abs(moon.fraction - fraction)).toBeLessThan(.005)
  })

  it('盈亏方向相反，经过半月时亮面从月牙连续变为凸月', () => {
    expect(moonPath(.25, true)).toContain('0 0 1 0 82 A41.000 82 0 0 0')
    expect(moonPath(.25, false)).toContain('0 0 0 0 82 A41.000 82 0 0 1')
    expect(moonPath(.75, true)).toContain('0 0 1 0 82 A41.000 82 0 0 1')
    expect(moonPath(.75, false)).toContain('0 0 0 0 82 A41.000 82 0 0 0')
  })

  it('选中日期仅影响年内天数，日夜切换复用山体并显示实际月面', async () => {
    function sky(when: string) {
      const minute = local(when)
      return { light: skyAtMinute(minute, solarWindow(shanghaiMidnight(minute))), moonPath: lunarPhase(minute).path }
    }
    const view = mount(BoardLandscape, { props: { day: '2026-12-31', ...sky('2026-12-31T12:00') } })
    const mountain = view.get('g[mask="url(#land-mist)"] path').element
    const sun = view.get('circle[fill="url(#land-sun)"]')
    expect(sun.attributes('mask')).toBe('url(#land-print)')
    const dots = view.findAll('#land-print path')
    const middle = Math.floor(dots.length / 2)
    const midWidth = Number(dots[middle].attributes('stroke-width'))
    expect(midWidth).toBeGreaterThan(.9 * Number(dots[0].attributes('stroke-width')))
    expect(midWidth).toBeGreaterThan(Number(view.findAll('#land-moon-print path')[middle].attributes('stroke-width')))
    expect(view.get('#land-limb stop:last-child').attributes('stop-opacity')).toBe('0')
    for (let i = 1; i < dots.length; i++) {
      for (const attribute of ['opacity','stroke-width']) {
        expect(Number(dots[i].attributes(attribute))).toBeLessThan(Number(dots[i - 1].attributes(attribute)))
      }
    }
    const original = sun.element.parentElement?.getAttribute('transform')
    await view.setProps({ day: '2027-01-01' })
    expect(view.text()).toContain('DAY 001 / 365')
    expect(sun.element.parentElement?.getAttribute('transform')).toBe(original)
    await view.setProps(sky('2026-12-31T16:55'))
    expect(view.findAll('use')).toHaveLength(2)
    expect(sun.element.parentElement?.getAttribute('transform')).not.toBe(original)
    const night = sky('2027-01-01T00:00')
    await view.setProps(night)
    expect(view.find('circle[fill="url(#land-sun)"]').exists()).toBe(false)
    expect(view.get('[mask="url(#land-moon-print)"] path').attributes('d')).toBe(night.moonPath)
    expect(view.get('path[fill="url(#land-moon)"]').attributes('d')).toBe(night.moonPath)
    expect(view.get('g[mask="url(#land-mist)"] path').element).toBe(mountain)
    view.unmount()
  })
})
