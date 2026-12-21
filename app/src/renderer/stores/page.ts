/** 主页面切换（白板 / 日历 / 资源库 / 设置页）：App.vue 据此用 v-show 保留各页状态。 */
import { ref, watch } from 'vue'
import { defineStore } from 'pinia'

export type AppPage = 'board' | 'calendar' | 'resources' | 'settings'

// 仅保存本机界面偏好。禁用浏览器存储时仍可在窗口内切换。
function preference(key: string) {
  const value = ref(false)
  try {
    value.value = window.localStorage.getItem(key) === '1'
  } catch { /* 保留默认值 */ }
  watch(value, enabled => {
    try {
      window.localStorage.setItem(key, enabled ? '1' : '0')
    } catch { /* 本次使用不受影响 */ }
  })
  return value
}

export const usePageStore = defineStore('page', () => {
  const compactNav = preference('schedule.compact-navigation')
  const plainBoard = preference('schedule.plain-board')
  function toggleNav(): void {
    compactNav.value = !compactNav.value
  }

  const currentPage = ref<AppPage>('board')
  /** 打开设置页前的页面：返回时恢复原主页（日期/视图由各页 v-show 保留）。 */
  const previousPage = ref<AppPage>('board')

  function goBoard(): void {
    currentPage.value = 'board'
  }

  function goCalendar(): void {
    currentPage.value = 'calendar'
  }

  function goResources(): void {
    currentPage.value = 'resources'
  }

  function openSettings(): void {
    if (currentPage.value !== 'settings') previousPage.value = currentPage.value
    currentPage.value = 'settings'
  }

  /** 设置页返回：恢复进入前的原页面（不重置日期、视图与计时）。 */
  function closeSettings(): void {
    currentPage.value = previousPage.value === 'settings' ? 'board' : previousPage.value
  }

  return {
    compactNav,
    plainBoard,
    toggleNav,
    currentPage,
    previousPage,
    goBoard,
    goCalendar,
    goResources,
    openSettings,
    closeSettings,
  }
})
