import { defineStore } from 'pinia'
import { ref } from 'vue'
import { usePageStore } from './page'

const seenKey = 'schedule.guide.seen'
export const useGuideStore = defineStore('guide', () => {
  const mode = ref<'tour' | 'manual' | null>(null)
  const topic = ref('board')
  const page = usePageStore()
  const restore = ref<typeof page.currentPage>()

  function start() {
    try {
      if (localStorage.getItem(seenKey)) return
    } catch { /* 仍可手动打开 */ }
    tour()
  }
  function tour() {
    if (mode.value === 'tour') return
    if (page.currentPage !== 'board') {
      restore.value = page.currentPage
      page.goBoard()
    }
    mode.value = 'tour'
  }
  function leaveTour() {
    if (mode.value !== 'tour') return
    try { localStorage.setItem(seenKey, '1') } catch { /* 不影响退出 */ }
    if (restore.value) page.currentPage = restore.value
    restore.value = undefined
  }
  function manual(id?: string) {
    leaveTour()
    topic.value = id || page.currentPage
    mode.value = 'manual'
  }
  function close() {
    leaveTour()
    mode.value = null
  }
  return { mode, topic, restore, start, tour, manual, close }
})
