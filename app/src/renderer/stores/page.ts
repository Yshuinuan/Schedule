/** 主页面切换（白板 / 日历 / 资源库 / 设置页）：App.vue 据此用 v-show 保留各页状态。 */
import { ref } from 'vue'
import { defineStore } from 'pinia'

export type AppPage = 'board' | 'calendar' | 'resources' | 'settings'

export const usePageStore = defineStore('page', () => {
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
    currentPage,
    previousPage,
    goBoard,
    goCalendar,
    goResources,
    openSettings,
    closeSettings,
  }
})
