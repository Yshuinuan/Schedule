<script setup lang="ts">
/**
 * 右侧 AI 面板：
 * - 会话消息 + 当日简报 + 内嵌计划预览卡 + 记忆抽屉 + Key 配置；
 * - 写操作只经 `confirm`（由计划卡触发），本组件不调用任何业务写命令；
 * - Key 输入只存在组件局部 ref，提交后立即清空，绝不写入 store/localStorage。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import AiMemoryPanel from './AiMemoryPanel.vue'
import AiPlanCard from './AiPlanCard.vue'
import type { AiDataSource } from '../data/AiDataSource'
import { aiDataSource } from '../data'
import { sortMessages } from '../lib/ai'
import { useAiStore } from '../stores/ai'

interface Props {
  source?: AiDataSource
  initiallyOpen?: boolean
}

const props = defineProps<Props>()

const store = useAiStore()
store.setSource(props.source ?? aiDataSource)
const {
  loaded,
  loading,
  error,
  messages,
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
} = storeToRefs(store)

const open = ref(props.initiallyOpen ?? false)
const memoryOpen = ref(false)
const inputText = ref('')
const keyFormOpen = ref(false)
/** Key 明文只允许存在这个局部 ref；提交后立刻清空。 */
const keyInput = ref('')
const keySubmitting = ref(false)
const clearConfirm = ref(false)

const plansByMessage = computed(() => new Map(plans.value.map(row => [row.messageId, row])))
const sortedMessages = computed(() => sortMessages(messages.value))
/**
 * 简报只从顶部 `brief()` 展示一次：p1t 起 clearSession 会保留被 daily_brief.message_id
 * 引用的消息，因此 `state().messages` 里可能同时出现它，列表必须过滤，避免渲染两次。
 */
const visibleMessages = computed(() => {
  const briefMessageId = brief.value?.message?.id ?? null
  const nonePrefix = '未执行任何操作：'
  return sortedMessages.value
    .filter(message => message.id !== briefMessageId)
    .map(message => {
      const card = plansByMessage.value.get(message.id)
      const actions = message.actions
      // 系统事实标记由主进程按这一轮实际发生的事写入，不依赖模型措辞。
      const fact = actions === 'query' ? '仅查询，未修改数据' : actions === 'none' ? '未执行任何操作' : null
      let body = message.body
      // 主进程给纯文字回复加了「未执行任何操作：」前缀（硬约束保留在库里）；界面上收进标记，正文不再重复。
      if (actions === 'none' && body.startsWith(nonePrefix)) body = body.slice(nonePrefix.length)
      return { ...message, card, body, fact }
    })
})
const configuredText = computed(() => {
  const status = keyStatus.value
  if (status === null) return '检查 Key 状态…'
  return status.configured ? `已配置 · ${status.model ?? '模型未知'}` : '未配置 API Key'
})
const canSend = computed(() => inputText.value.trim() !== '' && !sending.value)

function toggleOpen(): void {
  open.value = !open.value
  if (open.value && !loaded.value) void store.load()
}

function close(): void {
  open.value = false
  memoryOpen.value = false
  clearConfirm.value = false
}

function dismissOnBlank(): boolean {
  if (!open.value) return false
  close()
  return true
}

defineExpose({ dismissOnBlank })

async function send(): Promise<void> {
  if (!canSend.value) return
  const text = inputText.value
  inputText.value = ''
  await store.sendMessage(text)
  await scrollToBottom()
}

function onInputKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void send()
  }
}

async function retryMessage(messageId: string): Promise<void> {
  await store.retryMessage(messageId)
}

async function retryBrief(): Promise<void> {
  await store.refreshBrief()
}

function resend(planId: string): void {
  const request = messages.value.find(row => row.role === 'user' && row.planId === planId)
  if (request) void store.sendMessage(request.body)
}

async function submitKey(): Promise<void> {
  const value = keyInput.value
  if (value.trim() === '' || keySubmitting.value) return
  keySubmitting.value = true
  try {
    const ok = await store.setApiKey(value)
    if (ok) keyFormOpen.value = false
  } finally {
    // 无论成功失败，立即丢弃明文；它从未进入 store/localStorage。
    keyInput.value = ''
    keySubmitting.value = false
  }
}

function clearKey(): void {
  void store.clearApiKey()
}

function openClearConfirm(): void {
  clearConfirm.value = true
}

async function confirmClearSession(): Promise<void> {
  const ok = await store.clearSession()
  if (ok) clearConfirm.value = false
}

async function addMemory(payload: { text: string; topic: string }): Promise<void> {
  await store.addMemory(payload.text, payload.topic)
}

async function updateMemory(payload: { id: string; text: string }): Promise<void> {
  await store.updateMemory(payload.id, payload.text)
}

async function clearMemories(): Promise<void> {
  await store.clearMemories()
}

const messageArea = ref<HTMLElement | null>(null)

async function scrollToBottom(): Promise<void> {
  await nextTick()
  const area = messageArea.value
  if (area !== null) area.scrollTop = area.scrollHeight
}

watch([() => messages.value.length, sending], () => {
  void scrollToBottom()
})

onMounted(() => {
  if (open.value && !loaded.value) void store.load()
})
</script>

<template>
  <div class="ai-dock">
    <button
      class="ai-entry"
      :class="{ 'is-open': open }"
      data-ai-entry
      type="button"
      :aria-expanded="open"
      aria-label="打开 AI 助手"
      title="AI 助手"
      @click="toggleOpen"
    >
      <svg class="ai-entry__icon" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M10 2C11.4 9 13 10.6 20 12c-7 1.4-8.6 3-10 10C8.6 15 7 13.4 0 12 7 10.6 8.6 9 10 2Z"/>
        <path d="m19 0 1.3 3.7L24 5l-3.7 1.3L19 10l-1.3-3.7L14 5l3.7-1.3Z"/>
      </svg>
      AI 助手
    </button>

    <aside
      v-show="open"
      class="ai-panel"
      :class="{ 'is-open': open }"
      data-ai-panel
      aria-label="AI 助手"
    >
      <header class="ai-panel__header">
        <div class="ai-panel__brand">
          <p class="ai-panel__title">AI 助手</p>
          <p class="ai-panel__status" data-ai-key-status>{{ configuredText }}</p>
        </div>
        <div class="ai-panel__header-actions">
          <button
            class="ai-panel__icon-button"
            data-ai-memory-toggle
            type="button"
            :aria-expanded="memoryOpen"
            @click="memoryOpen = !memoryOpen"
          >
            记忆{{ memories.length > 0 ? ` ${memories.length}` : '' }}
          </button>
          <button class="ai-panel__icon-button" data-ai-clear-session type="button" @click="openClearConfirm">
            清空
          </button>
          <button class="ai-panel__icon-button" data-ai-close type="button" aria-label="收起面板" @click="close">
            ×
          </button>
        </div>
      </header>

      <div v-if="!memoryOpen" class="ai-panel__key" data-ai-key-area>
        <template v-if="keyStatus !== null && !keyStatus.configured">
          <button
            v-if="!keyFormOpen"
            class="ai-panel__link"
            data-ai-key-config-toggle
            type="button"
            @click="keyFormOpen = true"
          >
            配置 API Key
          </button>
          <form v-else class="ai-panel__key-form" data-ai-key-form @submit.prevent="submitKey">
            <input
              v-model="keyInput"
              class="ai-panel__key-input"
              data-ai-key-input
              type="password"
              autocomplete="off"
              placeholder="sk-…"
              aria-label="API Key"
            />
            <button class="ai-panel__icon-button" data-ai-key-submit type="submit" :disabled="keySubmitting">
              保存
            </button>
            <button
              class="ai-panel__icon-button"
              data-ai-key-cancel
              type="button"
              @click="keyFormOpen = false; keyInput = ''"
            >
              取消
            </button>
          </form>
        </template>
        <template v-else-if="keyStatus !== null && keyStatus.configured">
          <span class="ai-panel__key-ok">Key 已配置</span>
          <button class="ai-panel__link" data-ai-key-clear type="button" @click="clearKey">
            清除
          </button>
        </template>
      </div>

      <p v-if="error !== null" class="ai-panel__error" data-ai-error>{{ error }}</p>

      <div ref="messageArea" class="ai-panel__messages" data-ai-messages>
        <p v-if="loading && sortedMessages.length === 0" class="ai-panel__empty" data-ai-loading>
          正在加载会话…
        </p>

        <!-- 当日简报：固定在消息区顶部，清空会话后仍保留。 -->
        <article v-if="brief !== null && brief.message !== null" class="ai-brief" data-ai-brief>
          <p class="ai-brief__label">当日简报</p>
          <p class="ai-brief__body">{{ brief.message.body }}</p>
        </article>
        <div v-else-if="briefError !== null || brief?.state === 'failed'" class="ai-brief ai-brief--failed" data-ai-brief-failed>
          <p class="ai-brief__label">当日简报</p>
          <p class="ai-brief__body">{{ briefError ?? '简报生成失败' }}</p>
          <button class="ai-panel__link" data-ai-brief-retry type="button" @click="retryBrief">
            重试
          </button>
        </div>
        <p v-else-if="briefLoading" class="ai-panel__empty" data-ai-brief-loading>正在生成当日简报…</p>

        <!-- 记忆候选：出现在对话流顶部，可直接记住/跳过。 -->
        <div v-if="candidates.length > 0" class="ai-suggestions" data-ai-suggestions>
          <div
            v-for="candidate in candidates"
            :key="`suggestion-${candidate.id}`"
            class="ai-suggestion"
            data-ai-suggestion
            :data-candidate-id="candidate.id"
          >
            <p class="ai-suggestion__summary">{{ candidate.summary }}</p>
            <p class="ai-suggestion__meta">主题：{{ candidate.topic }} · 出现 {{ candidate.observationCount }} 次</p>
            <div class="ai-suggestion__actions">
              <button
                class="ai-panel__icon-button"
                data-ai-suggestion-skip
                type="button"
                :disabled="memoryBusy"
                @click="store.skipCandidate(candidate.id)"
              >
                跳过
              </button>
              <button
                class="ai-panel__icon-button"
                data-ai-suggestion-remember
                type="button"
                :disabled="memoryBusy"
                @click="store.confirmCandidate(candidate.id)"
              >
                记住
              </button>
            </div>
          </div>
        </div>

        <article
          v-for="message in visibleMessages"
          :key="message.id"
          class="ai-message"
          :class="`ai-message--${message.role}`"
          data-ai-message
          :data-message-id="message.id"
          :data-message-role="message.role"
          :data-request-state="message.requestState"
          :data-message-actions="message.actions ?? ''"
        >
          <p v-if="message.fact" class="ai-message__fact" data-ai-fact>{{ message.fact }}</p>
          <div v-if="!message.card || message.body" class="ai-message__bubble">
            <p class="ai-message__body">{{ message.body }}</p>
            <button v-if="message.retryText" type="button" class="ai-panel__link" :disabled="sending"
              @click="store.sendMessage(message.retryText)">重新生成</button>
            <div v-if="message.requestState === 'failed'" class="ai-message__failed" data-ai-message-failed>
              <span>请求失败。</span>
              <button
                class="ai-panel__link"
                data-ai-retry-message
                type="button"
                :disabled="messageBusy"
                @click="retryMessage(message.id)"
              >
                重试
              </button>
            </div>
            <p v-else-if="message.requestState === 'pending'" class="ai-message__pending" data-ai-message-pending>
              正在思考…
            </p>
          </div>

          <AiPlanCard
            v-if="message.card"
            :plan="message.card"
            :busy="planBusy || sending"
            :stale="planStale && actionPlanId === message.card.id"
            :stale-message="planStaleMessage"
            :error="actionPlanId === message.card.id ? planError : null"
            @confirm-all="store.confirmPlan(undefined, message.card)"
            @confirm-step="(step) => store.confirmPlan([step.id], message.card)"
            @cancel-step="(step) => store.cancelStep(step.id)"
            @retry-step="(step) => store.retryStep(step.id)"
            @resend="resend(message.card.id)"
          />
        </article>

        <div v-if="sending" class="ai-message ai-message--assistant" data-ai-pending>
          <div class="ai-message__bubble">
            <p class="ai-message__body">正在思考…</p>
            <p class="ai-message__pending">{{ pendingText }}</p>
          </div>
        </div>
      </div>

      <footer class="ai-panel__composer">
        <textarea
          v-model="inputText"
          class="ai-panel__input"
          data-ai-input
          rows="2"
          placeholder="和 AI 助手说点什么…（Enter 发送，Shift+Enter 换行）"
          @keydown="onInputKeydown"
        ></textarea>
        <button
          class="ai-panel__send"
          data-ai-send
          type="button"
          :disabled="!canSend"
          @click="send"
        >
          发送
        </button>
      </footer>

      <div v-if="clearConfirm" class="ai-panel__confirm" data-ai-clear-confirm>
        <p>{{ store.clearSessionText }}</p>
        <div class="ai-panel__confirm-actions">
          <button class="ai-panel__icon-button" data-ai-clear-cancel type="button" @click="clearConfirm = false">
            取消
          </button>
          <button
            class="ai-panel__icon-button ai-panel__icon-button--danger"
            data-ai-clear-confirm-button
            type="button"
            :disabled="planBusy"
            @click="confirmClearSession"
          >
            清空会话
          </button>
        </div>
      </div>

      <AiMemoryPanel
        v-if="memoryOpen"
        :memories="memories"
        :candidates="candidates"
        :busy="memoryBusy"
        :error="error"
        @close="memoryOpen = false"
        @add="addMemory"
        @update="updateMemory"
        @remove="store.removeMemory"
        @clear="clearMemories"
        @confirm-candidate="store.confirmCandidate"
        @skip-candidate="store.skipCandidate"
      />
    </aside>
  </div>
</template>

<style scoped>
.ai-dock {
  display: contents;
}

.ai-entry {
  position: relative;
  display: grid;
  place-items: center;
  width: var(--hit-area-min);
  height: var(--hit-area-min);
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
}

.ai-entry:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.ai-entry.is-open {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.ai-entry__icon {
  width: 19px;
  height: 19px;
}

/* 右侧面板：底部让开计时字幕与底部工具；切页/收起不丢会话。 */
.ai-panel {
  position: fixed;
  top: var(--space-group);
  right: var(--space-group);
  bottom: var(--dock-clearance);
  z-index: 56;
  display: flex;
  width: min(380px, calc(100vw - 32px));
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: rgba(255, 253, 246, 0.94);
  box-shadow: 0 8px 28px rgba(48, 66, 71, 0.18);
  backdrop-filter: blur(8px);
  pointer-events: auto;
}

.ai-panel__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-line-soft);
}

.ai-panel__brand {
  min-width: 0;
}

.ai-panel__title {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
}

.ai-panel__status {
  margin: 2px 0 0;
  overflow: hidden;
  color: var(--color-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-panel__header-actions {
  display: flex;
  flex: none;
  gap: 3px;
}

.ai-panel__icon-button {
  min-height: 26px;
  padding: 0 7px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: 10.5px;
  white-space: nowrap;
  cursor: pointer;
}

.ai-panel__icon-button:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.ai-panel__icon-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.ai-panel__icon-button--danger {
  border-color: rgba(150, 63, 56, 0.4);
  color: var(--color-error);
}

.ai-panel__key {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--color-line-soft);
  color: var(--color-muted);
  font-size: 10px;
}

.ai-panel__key-form {
  display: flex;
  flex: 1;
  gap: 4px;
}

.ai-panel__key-input {
  min-width: 0;
  flex: 1;
  height: 26px;
  padding: 0 7px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-size: 11px;
}

.ai-panel__key-ok {
  color: var(--color-accent);
}

.ai-panel__link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-accent);
  font-size: 10.5px;
  text-decoration: underline;
  cursor: pointer;
}

.ai-panel__error {
  margin: 6px 12px 0;
  padding: 5px 7px;
  border: 1px solid rgba(150, 63, 56, 0.36);
  border-radius: 5px;
  background: rgba(255, 247, 246, 0.9);
  color: var(--color-error);
  font-size: 10.5px;
  line-height: 1.5;
}

.ai-panel__messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px;
}

.ai-panel__empty {
  margin: 12px 4px;
  color: var(--color-muted);
  font-size: 11px;
}

.ai-brief {
  margin-bottom: 8px;
  padding: 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.8);
}

.ai-brief--failed {
  border-color: rgba(150, 63, 56, 0.3);
}

.ai-brief__label {
  margin: 0 0 2px;
  color: var(--color-muted);
  font-size: 9.5px;
  letter-spacing: 0.3px;
}

.ai-brief__body {
  margin: 0;
  color: var(--color-ink);
  font-size: 11.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ai-suggestions {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 8px;
}

.ai-suggestion {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.7);
}

.ai-suggestion__summary {
  margin: 0;
  color: var(--color-ink);
  font-size: 11px;
  line-height: 1.5;
}

.ai-suggestion__meta {
  margin: 0;
  color: var(--color-muted);
  font-size: 9.5px;
}

.ai-suggestion__actions {
  display: flex;
  justify-content: flex-end;
  gap: 3px;
}

.ai-message {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 9px;
}

.ai-message--user {
  align-items: flex-end;
}

.ai-message--assistant {
  align-items: flex-start;
}

.ai-message__bubble {
  max-width: 92%;
  padding: 7px 9px;
  border: 1px solid var(--color-line-soft);
  border-radius: 8px;
  background: var(--color-paper-white);
}

.ai-message--user .ai-message__bubble {
  border-color: var(--color-accent-soft);
  background: var(--color-accent-soft);
}

.ai-message__body {
  margin: 0;
  color: var(--color-ink);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ai-message__failed,
.ai-message__pending {
  margin: 4px 0 0;
  color: var(--color-error);
  font-size: 10px;
}

.ai-message__fact {
  margin: 0 0 4px 2px;
  color: var(--color-muted);
  font-size: 11px;
  letter-spacing: 0.02em;
}

.ai-message__pending {
  color: var(--color-muted);
}

.ai-panel__composer {
  display: flex;
  gap: 6px;
  padding: 8px 10px;
  border-top: 1px solid var(--color-line-soft);
}

.ai-panel__input {
  min-width: 0;
  flex: 1;
  min-height: 44px;
  max-height: 110px;
  padding: 6px 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
}

.ai-panel__send {
  min-width: 54px;
  border: 1px solid var(--color-accent);
  border-radius: 6px;
  background: var(--color-accent);
  color: #fffdf6;
  font-size: var(--text-aux);
  cursor: pointer;
}

.ai-panel__send:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.ai-panel__confirm {
  position: absolute;
  right: 10px;
  bottom: 74px;
  left: 10px;
  z-index: 3;
  padding: 9px;
  border: 1px solid rgba(150, 63, 56, 0.4);
  border-radius: 7px;
  background: rgba(255, 247, 246, 0.97);
  color: var(--color-error);
  font-size: 10.5px;
  line-height: 1.6;
  box-shadow: var(--shadow-panel);
}

.ai-panel__confirm p {
  margin: 0 0 6px;
}

.ai-panel__confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

@media (max-width: 1100px) {
  .ai-panel {
    width: min(360px, calc(100vw - 24px));
    bottom: var(--dock-clearance);
  }


}
</style>
