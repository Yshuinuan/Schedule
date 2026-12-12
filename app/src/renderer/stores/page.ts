/** 主页面切换（白板 / 日历 / 资源库）：App.vue 据此用 v-show 保留三个页面各自状态。 */
import { ref } from 'vue'
import { defineStore } from 'pinia'

export type AppPage = 'board' | 'calendar' | 'resources'

export const usePageStore = defineStore('page', () => {
  const currentPage = ref<AppPage>('board')

  function goBoard(): void {
    currentPage.value = 'board'
  }

  function goCalendar(): void {
    currentPage.value = 'calendar'
  }

  function goResources(): void {
    currentPage.value = 'resources'
  }

  return { currentPage, goBoard, goCalendar, goResources }
})
