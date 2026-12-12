/** 主页面切换（白板 / 日历）：App.vue 按它决定渲染哪个主视图。 */
import { ref } from 'vue'
import { defineStore } from 'pinia'

export type AppPage = 'board' | 'calendar'

export const usePageStore = defineStore('page', () => {
  const currentPage = ref<AppPage>('board')

  function goBoard(): void {
    currentPage.value = 'board'
  }

  function goCalendar(): void {
    currentPage.value = 'calendar'
  }

  return { currentPage, goBoard, goCalendar }
})
