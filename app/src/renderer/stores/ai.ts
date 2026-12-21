/**
 * AI 面板唯一状态源（当前单会话）。
 *
 * 铁律：
 * - 写操作只展示计划，`confirm` 是唯一执行入口；本 store 不直接调用任何业务写命令。
 * - `setApiKey(key)` 的 key 只作为参数转发给数据源，不写入任何 ref/state/localStorage。
 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import type {
  AiKeyStatusDto,
  AiPlanDto,
  AiStateDto,
  ChatMessageDto,
  DailyBriefDto,
  MemoryCandidateDto,
  MemoryDto,
} from '../../shared/api'
import { useBoardStore } from './board'
import { useCalendarStore } from './calendar'
import { usePageStore } from './page'
import { aiDataSource } from '../data'
import type { AiDataSource } from '../data/AiDataSource'
import { isBoardDataError } from '../data/errors'
import {
  CLEAR_SESSION_CONFIRM_TEXT,
  memoryClearConfirmText,
  readyStepIds,
} from '../lib/ai'

function mapAiError(error: unknown): string {
  if (isBoardDataError(error)) return error.message
  return error instanceof Error ? error.message : String(error)
}

export const useAiStore = defineStore('ai', () => {
  let source: AiDataSource = aiDataSource

  const loaded = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const messages = ref<ChatMessageDto[]>([])
  const plan = ref<AiPlanDto | null>(null)
  const plans = ref<AiPlanDto[]>([])
  const actionPlanId = ref<string | null>(null)

  function updatePlan(updated: AiPlanDto): void {
    plans.value = [...plans.value.filter(row => row.id !== updated.id), updated]
    if (!plan.value || plan.value.id === updated.id) plan.value = updated
  }
  const memories = ref<MemoryDto[]>([])
  const candidates = ref<MemoryCandidateDto[]>([])
  const brief = ref<DailyBriefDto | null>(null)
  const briefLoading = ref(false)
  const briefError = ref<string | null>(null)
  const keyStatus = ref<AiKeyStatusDto | null>(null)

  const sending = ref(false)
  const pendingText = ref('')
  const messageBusy = ref(false)
  const planBusy = ref(false)
  const memoryBusy = ref(false)

  /** 计划内联错误 / STALE 状态（STALE 时保留旧计划，不强写）。 */
  const planError = ref<string | null>(null)
  const planStale = ref(false)
  const planStaleMessage = ref<string | null>(null)
  const lastSentText = ref('')

  const clearSessionText = CLEAR_SESSION_CONFIRM_TEXT
  const readyIds = computed(() => (plan.value === null ? [] : readyStepIds(plan.value)))
  const canConfirmPlan = computed(() => readyIds.value.length > 0 && !planBusy.value)
  const pendingMemoryCount = computed(() => memories.value.length)

  function setSource(next: AiDataSource): void {
    source = next
  }

  async function refreshState(): Promise<void> {
    const next: AiStateDto = await source.state()
    messages.value = next.messages
    plan.value = next.plan
    plans.value = next.plans ?? (next.plan ? [next.plan] : [])
    memories.value = next.memories
    candidates.value = next.candidates
  }

  async function loadBrief(): Promise<void> {
    briefLoading.value = true
    briefError.value = null
    try {
      brief.value = await source.brief()
    } catch (caught) {
      briefError.value = mapAiError(caught)
    } finally {
      briefLoading.value = false
    }
  }

  async function loadKeyStatus(): Promise<void> {
    try {
      keyStatus.value = await source.keyStatus()
    } catch (caught) {
      error.value = mapAiError(caught)
    }
  }

  /** 首次打开面板：会话状态 + 简报 + Key 状态。 */
  async function load(): Promise<void> {
    if (loading.value) return
    loading.value = true
    error.value = null
    try {
      await Promise.all([refreshState(), loadBrief(), loadKeyStatus()])
      loaded.value = true
    } catch (caught) {
      error.value = mapAiError(caught)
    } finally {
      loading.value = false
    }
  }

  async function refreshBrief(): Promise<void> {
    await loadBrief()
  }

  async function sendMessage(text: string): Promise<boolean> {
    const trimmed = text.trim()
    if (trimmed === '' || sending.value) return false
    error.value = null
    sending.value = true
    pendingText.value = trimmed
    lastSentText.value = trimmed
    planError.value = null
    planStale.value = false
    planStaleMessage.value = null
    try {
      const result = await source.send({ text: trimmed })
      await refreshState()
      if (result.plan !== null) {
        plan.value = result.plan
        updatePlan(result.plan)
      }
      return true
    } catch (caught) {
      error.value = mapAiError(caught)
      // 失败仍保留用户消息（由后端落库），重拉状态展示 failed 行。
      try {
        await refreshState()
      } catch {
        // 保留原始错误提示。
      }
      return false
    } finally {
      sending.value = false
      pendingText.value = ''
    }
  }

  async function retryMessage(messageId: string): Promise<void> {
    if (messageBusy.value) return
    messageBusy.value = true
    error.value = null
    try {
      await source.retryMessage({ messageId })
      await refreshState()
    } catch (caught) {
      error.value = mapAiError(caught)
    } finally {
      messageBusy.value = false
    }
  }

  // 已经提交的步骤不能因界面刷新失败而被当成写入失败。
  async function refreshAfterWrite(): Promise<void> {
    const board = useBoardStore()
    const calendar = useCalendarStore()
    const reads: Promise<void>[] = []
    if (board.currentDay) {
      reads.push(board.refreshBoardSnapshot(), calendar.loadBoardDay(board.currentDay))
    }
    if (usePageStore().currentPage === 'calendar') reads.push(calendar.load())
    const results = await Promise.allSettled(reads)
    if (results.some(result => result.status === 'rejected')) {
      error.value = '操作已执行，刷新页面失败，请切换页面重试'
    }
  }

  async function confirmPlan(stepIds?: string[], target = plan.value): Promise<boolean> {
    const current = target
    if (current === null || planBusy.value) return false
    actionPlanId.value = current.id
    const ids = stepIds ?? readyStepIds(current)
    if (ids.length === 0) return false
    planBusy.value = true
    planError.value = null
    planStale.value = false
    planStaleMessage.value = null
    try {
      updatePlan(await source.confirm({ planId: current.id, stepIds: ids }))
      await refreshAfterWrite()
      return true
    } catch (caught) {
      // 批量确认中其他步骤可能已提交，按数据库结果更新，不自动重试。
      try {
        const next = await source.state()
        const actual = next.plans?.find(row => row.id === current.id) ?? next.plan
        if (actual?.id === current.id) {
          updatePlan(actual)
          if (actual.steps.some(step => step.state === 'done' &&
            !current.steps.some(old => old.id === step.id && old.state === 'done'))) await refreshAfterWrite()
        }
      } catch { /* 保留原始错误 */ }
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        // 目标已被改动：保留旧卡、提示重新预览，不自动强写。
        planStale.value = true
        planStaleMessage.value = caught.message
      } else {
        planError.value = mapAiError(caught)
      }
      return false
    } finally {
      planBusy.value = false
    }
  }

  async function cancelStep(stepId: string): Promise<void> {
    if (planBusy.value) return
    planBusy.value = true
    planError.value = null
    try {
      actionPlanId.value = plans.value.find(row => row.steps.some(step => step.id === stepId))?.id ?? null
      planStale.value = false
      updatePlan(await source.cancelStep({ stepId }))
    } catch (caught) {
      planError.value = mapAiError(caught)
    } finally {
      planBusy.value = false
    }
  }

  async function retryStep(stepId: string): Promise<void> {
    if (planBusy.value) return
    planBusy.value = true
    planError.value = null
    planStale.value = false
    try {
      actionPlanId.value = plans.value.find(row => row.steps.some(step => step.id === stepId))?.id ?? null
      updatePlan(await source.retryStep({ stepId }))
      await refreshAfterWrite()
    } catch (caught) {
      if (isBoardDataError(caught) && caught.code === 'STALE_VERSION') {
        planStale.value = true
        planStaleMessage.value = caught.message
      } else {
        planError.value = mapAiError(caught)
      }
    } finally {
      planBusy.value = false
    }
  }

  /** 「重新发送」：用最近一次用户输入重新生成预览（不执行旧计划）。 */
  async function resendLastMessage(): Promise<boolean> {
    if (lastSentText.value.trim() === '') return false
    planStale.value = false
    planStaleMessage.value = null
    return sendMessage(lastSentText.value)
  }

  async function clearSession(): Promise<boolean> {
    if (planBusy.value) return false
    planBusy.value = true
    try {
      const preservedBrief = brief.value
      await source.clearSession()
      messages.value = []
      plan.value = null
      plans.value = []
      planError.value = null
      planStale.value = false
      planStaleMessage.value = null
      // 简报与记忆不随会话清空。保留当前简报快照：
      // 主进程 clearSession 清理消息时可能把简报消息一并删掉，重拉会得到 message=null；
      // 这里保留已展示的简报，避免用户看到「清空会话把简报也清了」。
      brief.value = preservedBrief
      await refreshState()
      return true
    } catch (caught) {
      error.value = mapAiError(caught)
      return false
    } finally {
      planBusy.value = false
    }
  }

  async function setApiKey(key: string): Promise<boolean> {
    error.value = null
    try {
      await source.setApiKey({ key })
      await loadKeyStatus()
      return true
    } catch (caught) {
      error.value = mapAiError(caught)
      return false
    }
  }

  async function clearApiKey(): Promise<void> {
    try {
      await source.clearApiKey()
      await loadKeyStatus()
    } catch (caught) {
      error.value = mapAiError(caught)
    }
  }

  async function addMemory(text: string, topic: string): Promise<boolean> {
    if (text.trim() === '' || memoryBusy.value) return false
    memoryBusy.value = true
    try {
      await source.memoryAdd({ text: text.trim(), topic: topic.trim() })
      memories.value = await source.memoryList()
      return true
    } catch (caught) {
      error.value = mapAiError(caught)
      return false
    } finally {
      memoryBusy.value = false
    }
  }

  async function updateMemory(id: string, text: string): Promise<boolean> {
    if (text.trim() === '' || memoryBusy.value) return false
    memoryBusy.value = true
    try {
      await source.memoryUpdate({ id, text: text.trim() })
      memories.value = await source.memoryList()
      return true
    } catch (caught) {
      error.value = mapAiError(caught)
      return false
    } finally {
      memoryBusy.value = false
    }
  }

  async function removeMemory(id: string): Promise<void> {
    if (memoryBusy.value) return
    memoryBusy.value = true
    try {
      await source.memoryRemove({ id })
      memories.value = await source.memoryList()
    } catch (caught) {
      error.value = mapAiError(caught)
    } finally {
      memoryBusy.value = false
    }
  }

  async function clearMemories(): Promise<void> {
    if (memoryBusy.value) return
    memoryBusy.value = true
    try {
      await source.memoryClear()
      memories.value = await source.memoryList()
      candidates.value = []
    } catch (caught) {
      error.value = mapAiError(caught)
    } finally {
      memoryBusy.value = false
    }
  }

  async function confirmCandidate(candidateId: string): Promise<void> {
    if (memoryBusy.value) return
    memoryBusy.value = true
    try {
      await source.memoryConfirmCandidate({ id: candidateId })
      await refreshState()
    } catch (caught) {
      error.value = mapAiError(caught)
    } finally {
      memoryBusy.value = false
    }
  }

  async function skipCandidate(candidateId: string): Promise<void> {
    if (memoryBusy.value) return
    memoryBusy.value = true
    try {
      await source.memorySkipCandidate({ id: candidateId })
      await refreshState()
    } catch (caught) {
      error.value = mapAiError(caught)
    } finally {
      memoryBusy.value = false
    }
  }

  return {
    loaded,
    loading,
    error,
    messages,
    plan,
    plans,
    actionPlanId,
    memories,
    candidates,
    brief,
    briefLoading,
    briefError,
    keyStatus,
    sending,
    pendingText,
    messageBusy,
    planBusy,
    memoryBusy,
    planError,
    planStale,
    planStaleMessage,
    lastSentText,
    clearSessionText,
    readyIds,
    canConfirmPlan,
    pendingMemoryCount,
    memoryClearConfirmText,
    setSource,
    load,
    refreshState,
    refreshBrief,
    sendMessage,
    retryMessage,
    confirmPlan,
    cancelStep,
    retryStep,
    resendLastMessage,
    clearSession,
    setApiKey,
    clearApiKey,
    addMemory,
    updateMemory,
    removeMemory,
    clearMemories,
    confirmCandidate,
    skipCandidate,
  }
})
