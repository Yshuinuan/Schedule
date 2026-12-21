<script setup lang="ts">
/**
 * 底部番茄钟字幕 + 悬停控制 + 时长设置 + 右下番茄钟入口。
 *
 * 纪律：渲染器只显示。倒计时数字由快照 `remainingMs`/`serverNowMs` 本地插值刷新；
 * 状态切换全部走 `timer.*` 命令并以返回快照为准；本地不累计、不切阶段。
 * 订阅在 onBeforeUnmount 退订，避免切页/热更新叠加多个监听。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { TimerPhase, TimerRunState, TimerSnapshotDto } from '../../shared/api'
import { timerDataSource } from '../data'
import type { TimerDataSource } from '../data/TimerDataSource'
import { isBoardDataError } from '../data/errors'
import { playTimerChime } from '../lib/chime'
import {
  TIMER_FOCUS_MAX,
  TIMER_FOCUS_MIN,
  TIMER_REST_MAX,
  TIMER_REST_MIN,
  canEndFocus,
  canSkipBreak,
  clampDuration,
  formatClock,
  formatFocusDuration,
  parseDurationInput,
  primaryAction,
  progressRatio,
  remainingMsAt,
  timerStatusLabel,
} from '../lib/timer'

interface Props {
  /** 测试注入；运行期用 data 单例。 */
  source?: TimerDataSource
  /** 初始显隐：stored=读 localStorage（默认隐藏）；测试用 shown/hidden。 */
  initialVisibility?: 'stored' | 'shown' | 'hidden'
}

const props = defineProps<Props>()

const CAPTION_VISIBLE_KEY = 'schedule.timerCaptionVisible'
const EXPAND_DELAY_MS = 160
const COLLAPSE_DELAY_MS = 300
const BOUNCE_DURATION_MS = 520

const source: TimerDataSource = props.source ?? timerDataSource

function readStoredVisibility(): boolean {
  try {
    return window.localStorage.getItem(CAPTION_VISIBLE_KEY) === '1'
  } catch {
    return false
  }
}

function readInitialVisibility(): boolean {
  if (props.initialVisibility === 'shown') return true
  if (props.initialVisibility === 'hidden') return false
  return readStoredVisibility()
}

const visible = ref(readInitialVisibility())
const snapshot = ref<TimerSnapshotDto | null>(null)
const nowMs = ref(performance.now())
const loading = ref(true)
const busy = ref(false)
const error = ref<string | null>(null)

const expanded = ref(false)
const bouncing = ref(false)
const settingsOpen = ref(false)
const settingsSaving = ref(false)
const settingsError = ref<string | null>(null)
const focusDraft = ref(25)
const restDraft = ref(5)
const focusText = ref('25')
const restText = ref('5')

const captionEl = ref<HTMLElement | null>(null)
let unsubscribe: (() => void) | null = null
let displayTimer: ReturnType<typeof setInterval> | null = null
let expandTimer: ReturnType<typeof setTimeout> | null = null
let collapseTimer: ReturnType<typeof setTimeout> | null = null
let bounceTimer: ReturnType<typeof setTimeout> | null = null
/** 手动结束/跳过：下一次 idle 快照不再当作自然到时。 */
let suppressNextNatural = false

const phase = computed<TimerPhase>(() => snapshot.value?.phase ?? 'focus')
const runState = computed<TimerRunState>(() => snapshot.value?.state ?? 'idle')
const isBreak = computed(() => phase.value === 'shortBreak')
const remaining = computed(() =>
  snapshot.value === null ? 0 : remainingMsAt(snapshot.value, nowMs.value),
)
const clock = computed(() => formatClock(remaining.value))
const progress = computed(() =>
  snapshot.value === null ? 0 : progressRatio(snapshot.value, remaining.value),
)
const statusLabel = computed(() => timerStatusLabel(phase.value, runState.value))
const progressColor = computed(() => (isBreak.value ? '#8fbf9f' : '#7d93a8'))

const primaryKind = computed(() => primaryAction(runState.value))
const primaryLabel = computed(() => {
  if (primaryKind.value === 'pause') return '暂停'
  if (primaryKind.value === 'resume') return '继续'
  return '开始'
})
const showEnd = computed(() => canEndFocus(phase.value, runState.value))
const showSkip = computed(() => canSkipBreak(phase.value))
const todayText = computed(() => formatFocusDuration(snapshot.value?.todayFocusMs ?? 0))
const soundEnabled = computed(() => snapshot.value?.soundEnabled ?? true)
const animationEnabled = computed(() => snapshot.value?.animationEnabled ?? true)

const settingsValid = computed(
  () =>
    parseDurationInput(focusText.value, TIMER_FOCUS_MIN, TIMER_FOCUS_MAX) !== null &&
    parseDurationInput(restText.value, TIMER_REST_MIN, TIMER_REST_MAX) !== null,
)

function readErrorMessage(caught: unknown): string {
  if (isBoardDataError(caught)) return caught.message
  return caught instanceof Error ? caught.message : String(caught)
}

function triggerNaturalFeedback(next: TimerSnapshotDto): void {
  if (next.animationEnabled) {
    bouncing.value = true
    if (bounceTimer !== null) clearTimeout(bounceTimer)
    bounceTimer = setTimeout(() => {
      bouncing.value = false
      bounceTimer = null
    }, BOUNCE_DURATION_MS)
  }
  if (next.soundEnabled) playTimerChime()
}

/**
 * 应用快照。只有事件来源、且上一 snapshot 在运行中、下一 snapshot 回到 idle 并切换了阶段，
 * 才视为自然到时；手动 stop/skip 通过 suppressNextNatural 抑制。
 */
function applySnapshot(next: TimerSnapshotDto, origin: 'event' | 'command' | 'refresh'): void {
  const previous = snapshot.value
  let naturalEnd = false
  if (origin === 'event' && previous !== null && previous.state !== 'idle' && next.state === 'idle') {
    naturalEnd =
      !suppressNextNatural &&
      ((previous.phase === 'focus' && next.phase === 'shortBreak') ||
        (previous.phase === 'shortBreak' && next.phase === 'focus'))
  }
  if (next.state === 'idle') suppressNextNatural = false
  snapshot.value = next
  if (naturalEnd) triggerNaturalFeedback(next)
}

async function refresh(): Promise<void> {
  try {
    applySnapshot(await source.get(), 'refresh')
  } catch (caught) {
    error.value = readErrorMessage(caught)
  } finally {
    loading.value = false
  }
}

type CommandName = 'start' | 'pause' | 'resume' | 'stop' | 'skip'

async function runCommand(command: CommandName): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  if (command === 'stop' || command === 'skip') suppressNextNatural = true
  try {
    const next = await source[command]()
    applySnapshot(next, 'command')
  } catch (caught) {
    suppressNextNatural = false
    error.value = readErrorMessage(caught)
    // INVALID_INPUT（如 idle 点暂停）：就地提示并重拉快照，显示以主进程为准。
    await refresh()
  } finally {
    busy.value = false
  }
}

async function toggleSound(): Promise<void> {
  if (busy.value || snapshot.value === null) return
  busy.value = true
  error.value = null
  try {
    applySnapshot(
      await source.setToggles({ soundEnabled: !snapshot.value.soundEnabled }),
      'command',
    )
  } catch (caught) {
    error.value = readErrorMessage(caught)
  } finally {
    busy.value = false
  }
}

async function toggleAnimation(): Promise<void> {
  if (busy.value || snapshot.value === null) return
  busy.value = true
  error.value = null
  try {
    applySnapshot(
      await source.setToggles({ animationEnabled: !snapshot.value.animationEnabled }),
      'command',
    )
  } catch (caught) {
    error.value = readErrorMessage(caught)
  } finally {
    busy.value = false
  }
}

function syncDrafts(): void {
  focusDraft.value = snapshot.value?.focusMin ?? 25
  restDraft.value = snapshot.value?.restMin ?? 5
  focusText.value = String(focusDraft.value)
  restText.value = String(restDraft.value)
  settingsError.value = null
}

function openSettings(): void {
  settingsOpen.value = true
  expanded.value = true
  syncDrafts()
}

function closeSettings(): void {
  settingsOpen.value = false
  settingsError.value = null
}

function updateSettingsError(): void {
  const focus = parseDurationInput(focusText.value, TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)
  if (focus === null) {
    settingsError.value = `专注时长需为 ${TIMER_FOCUS_MIN}–${TIMER_FOCUS_MAX} 的整数分钟`
    return
  }
  const rest = parseDurationInput(restText.value, TIMER_REST_MIN, TIMER_REST_MAX)
  if (rest === null) {
    settingsError.value = `休息时长需为 ${TIMER_REST_MIN}–${TIMER_REST_MAX} 的整数分钟`
    return
  }
  settingsError.value = null
}

/** 输入时就地校验；合法值写入 draft（上次有效值），越界则保留旧 draft。 */
function refreshDraftsFromText(): void {
  const focus = parseDurationInput(focusText.value, TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)
  if (focus !== null) focusDraft.value = focus
  const rest = parseDurationInput(restText.value, TIMER_REST_MIN, TIMER_REST_MAX)
  if (rest !== null) restDraft.value = rest
  updateSettingsError()
}

function onFocusInput(event: Event): void {
  focusText.value = (event.target as HTMLInputElement).value
  refreshDraftsFromText()
}

function onRestInput(event: Event): void {
  restText.value = (event.target as HTMLInputElement).value
  refreshDraftsFromText()
}

function stepFocus(delta: number): void {
  focusDraft.value = clampDuration(focusDraft.value + delta, TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)
  focusText.value = String(focusDraft.value)
  settingsError.value = null
}

function stepRest(delta: number): void {
  restDraft.value = clampDuration(restDraft.value + delta, TIMER_REST_MIN, TIMER_REST_MAX)
  restText.value = String(restDraft.value)
  settingsError.value = null
}

function validateDraft(): boolean {
  const focus = parseDurationInput(focusText.value, TIMER_FOCUS_MIN, TIMER_FOCUS_MAX)
  if (focus === null) {
    settingsError.value = `专注时长需为 ${TIMER_FOCUS_MIN}–${TIMER_FOCUS_MAX} 的整数分钟`
    return false
  }
  const rest = parseDurationInput(restText.value, TIMER_REST_MIN, TIMER_REST_MAX)
  if (rest === null) {
    settingsError.value = `休息时长需为 ${TIMER_REST_MIN}–${TIMER_REST_MAX} 的整数分钟`
    return false
  }
  focusDraft.value = focus
  restDraft.value = rest
  return true
}

async function saveDurations(): Promise<void> {
  if (settingsSaving.value || !validateDraft()) return
  settingsSaving.value = true
  settingsError.value = null
  error.value = null
  try {
    applySnapshot(
      await source.setDurations({
        focusMin: focusDraft.value,
        restMin: restDraft.value,
      }),
      'command',
    )
    closeSettings()
  } catch (caught) {
    settingsError.value = readErrorMessage(caught)
  } finally {
    settingsSaving.value = false
  }
}

function clearExpandTimer(): void {
  if (expandTimer !== null) {
    clearTimeout(expandTimer)
    expandTimer = null
  }
}

function clearCollapseTimer(): void {
  if (collapseTimer !== null) {
    clearTimeout(collapseTimer)
    collapseTimer = null
  }
}

function scheduleCollapse(): void {
  clearCollapseTimer()
  if (!expanded.value) return
  collapseTimer = setTimeout(() => {
    collapseTimer = null
    expanded.value = false
    if (settingsOpen.value) settingsOpen.value = false
  }, COLLAPSE_DELAY_MS)
}

function onCaptionEnter(): void {
  clearCollapseTimer()
  clearExpandTimer()
  if (expanded.value) return
  expandTimer = setTimeout(() => {
    expandTimer = null
    expanded.value = true
  }, EXPAND_DELAY_MS)
}

function onCaptionLeave(): void {
  clearExpandTimer()
  scheduleCollapse()
}

function onCaptionFocusIn(): void {
  clearCollapseTimer()
  clearExpandTimer()
  expanded.value = true
}

function onCaptionFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget as Node | null
  if (next !== null && captionEl.value?.contains(next)) return
  scheduleCollapse()
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!settingsOpen.value || settingsSaving.value) return
  const target = event.target as Node | null
  if (target !== null && captionEl.value?.contains(target)) return
  closeSettings()
}

function dismissOnBlank(): boolean {
  if (!expanded.value) return false
  if (!settingsSaving.value) {
    clearExpandTimer()
    clearCollapseTimer()
    closeSettings()
    expanded.value = false
  }
  return true
}

function toggleVisible(): void {
  visible.value = !visible.value
  if (!visible.value) {
    clearExpandTimer()
    clearCollapseTimer()
    expanded.value = false
    closeSettings()
  }
}

watch(visible, (value) => {
  if (props.initialVisibility === 'shown' || props.initialVisibility === 'hidden') return
  try {
    window.localStorage.setItem(CAPTION_VISIBLE_KEY, value ? '1' : '0')
  } catch {
    // localStorage 不可用就算了，不阻断计时。
  }
})

onMounted(() => {
  unsubscribe = source.onChange((next) => applySnapshot(next, 'event'))
  void refresh()
  displayTimer = setInterval(() => {
    nowMs.value = performance.now()
  }, 250)
  document.addEventListener('pointerdown', onDocumentPointerDown)
})

onBeforeUnmount(() => {
  if (unsubscribe !== null) {
    unsubscribe()
    unsubscribe = null
  }
  if (displayTimer !== null) {
    clearInterval(displayTimer)
    displayTimer = null
  }
  clearExpandTimer()
  clearCollapseTimer()
  if (bounceTimer !== null) {
    clearTimeout(bounceTimer)
    bounceTimer = null
  }
  document.removeEventListener('pointerdown', onDocumentPointerDown)
})

defineExpose({
  dismissOnBlank,
  /** 测试用：当前快照与显隐，便于断言事件覆盖。 */
  snapshot,
  visible,
})
</script>

<template>
  <div class="timer-dock">
    <button
      class="timer-entry"
      :class="{ 'is-active': visible, 'is-running': runState === 'running' }"
      data-timer-entry
      type="button"
      :aria-pressed="visible"
      aria-label="番茄钟（显示或隐藏底部字幕）"
      title="番茄钟（显示或隐藏底部字幕）"
      @click="toggleVisible"
    >
      <svg class="timer-entry__icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="11" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4" />
        <path d="M10 7.4V11l2.4 1.5M7.4 3.2h5.2M10 3.2v1.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
      </svg>
      番茄钟
      <span v-if="runState === 'running'" class="timer-entry__dot" aria-hidden="true"></span>
    </button>

    <section
      v-show="visible"
      ref="captionEl"
      class="timer-caption"
      :class="[
        `is-${phase}`,
        { 'is-expanded': expanded, 'is-bouncing': bouncing },
      ]"
      data-timer-caption
      :data-phase="phase"
      :data-state="runState"
      :data-expanded="expanded ? 'true' : 'false'"
      :aria-label="`${statusLabel} ${clock}`"
      tabindex="0"
      @mouseenter="onCaptionEnter"
      @mouseleave="onCaptionLeave"
      @focusin="onCaptionFocusIn"
      @focusout="onCaptionFocusOut"
    >
      <div
        class="timer-caption__controls"
        :class="{ 'is-open': expanded }"
        :aria-hidden="!expanded"
        data-timer-controls
      >
        <div class="timer-controls__actions">
          <button
            class="timer-control"
            data-timer-primary
            type="button"
            :disabled="busy"
            @click="runCommand(primaryKind)"
          >
            {{ primaryLabel }}
          </button>
          <button
            v-if="showEnd"
            class="timer-control"
            data-timer-end
            type="button"
            :disabled="busy"
            @click="runCommand('stop')"
          >
            提前结束
          </button>
          <button
            v-if="showSkip"
            class="timer-control"
            data-timer-skip
            type="button"
            :disabled="busy"
            @click="runCommand('skip')"
          >
            跳过
          </button>
        </div>

        <div class="timer-controls__today" data-timer-today>
          <span class="timer-controls__today-label">今日累计</span>
          <span class="timer-controls__today-value">{{ todayText }}</span>
        </div>

        <div class="timer-controls__settings">
          <button
            class="timer-icon-control"
            :class="{ 'is-active': settingsOpen }"
            data-timer-settings-toggle
            type="button"
            :aria-expanded="settingsOpen"
            title="时长设置"
            @click="settingsOpen ? closeSettings() : openSettings()"
          >
            <span class="timer-icon-control__label">时长</span>
          </button>
          <button
            class="timer-icon-control"
            data-timer-sound
            type="button"
            :disabled="busy"
            :aria-pressed="soundEnabled"
            @click="toggleSound"
          >
            声音 {{ soundEnabled ? '开' : '关' }}
          </button>
          <button
            class="timer-icon-control"
            data-timer-animation
            type="button"
            :disabled="busy"
            :aria-pressed="animationEnabled"
            @click="toggleAnimation"
          >
            动画 {{ animationEnabled ? '开' : '关' }}
          </button>
        </div>
      </div>

      <div v-if="settingsOpen" class="timer-settings" data-timer-settings @keydown.esc="closeSettings">
        <header class="timer-settings__header">
          <h2 class="timer-settings__title">时长设置</h2>
          <button
            class="timer-settings__close"
            data-timer-settings-close
            type="button"
            aria-label="关闭时长设置"
            @click="closeSettings"
          >
            ×
          </button>
        </header>
        <p class="timer-settings__note" data-timer-durations-note>
          调整只对下一次开始生效，当前这一轮不会改变。
        </p>
        <div class="timer-settings__row">
          <span class="timer-settings__label">专注时长</span>
          <button
            class="timer-stepper"
            data-timer-focus-minus
            type="button"
            :disabled="focusDraft <= TIMER_FOCUS_MIN"
            aria-label="减少专注时长"
            @click="stepFocus(-1)"
          >
            −
          </button>
          <input
            class="timer-settings__input"
            data-timer-focus-input
            type="text"
            inputmode="numeric"
            :value="focusText"
            aria-label="专注时长（分钟）"
            @input="onFocusInput"
          />
          <button
            class="timer-stepper"
            data-timer-focus-plus
            type="button"
            :disabled="focusDraft >= TIMER_FOCUS_MAX"
            aria-label="增加专注时长"
            @click="stepFocus(1)"
          >
            +
          </button>
          <span class="timer-settings__unit">分钟</span>
        </div>
        <div class="timer-settings__row">
          <span class="timer-settings__label">休息时长</span>
          <button
            class="timer-stepper"
            data-timer-rest-minus
            type="button"
            :disabled="restDraft <= TIMER_REST_MIN"
            aria-label="减少休息时长"
            @click="stepRest(-1)"
          >
            −
          </button>
          <input
            class="timer-settings__input"
            data-timer-rest-input
            type="text"
            inputmode="numeric"
            :value="restText"
            aria-label="休息时长（分钟）"
            @input="onRestInput"
          />
          <button
            class="timer-stepper"
            data-timer-rest-plus
            type="button"
            :disabled="restDraft >= TIMER_REST_MAX"
            aria-label="增加休息时长"
            @click="stepRest(1)"
          >
            +
          </button>
          <span class="timer-settings__unit">分钟</span>
        </div>
        <p v-if="settingsError !== null" class="timer-settings__error" data-timer-settings-error>
          {{ settingsError }}
        </p>
        <footer class="timer-settings__footer">
          <button class="timer-settings__button" data-timer-settings-cancel type="button" @click="closeSettings">
            取消
          </button>
          <button
            class="timer-settings__button timer-settings__button--primary"
            data-timer-settings-save
            type="button"
            :disabled="settingsSaving || !settingsValid"
            @click="saveDurations"
          >
            保存
          </button>
        </footer>
      </div>

      <div class="timer-caption__bar">
        <span class="timer-caption__icon" aria-hidden="true">
          <svg viewBox="0 0 20 20">
            <circle cx="10" cy="11" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path d="M10 7.4V11l2.4 1.5M7.4 3.2h5.2M10 3.2v1.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
        </span>
        <span class="timer-caption__face">
          <span class="timer-caption__clock" data-timer-clock>{{ clock }}</span>
          <span v-if="isBreak" class="timer-caption__breath" data-timer-breath>Take a breath</span>
        </span>
        <p v-if="error !== null" class="timer-caption__error" data-timer-error role="status">
          {{ error }}
        </p>
        <span class="timer-caption__progress" :class="`is-${phase}`" aria-hidden="true">
          <span
            class="timer-caption__progress-fill"
            data-timer-progress
            :style="{ width: `${Math.round(progress * 1000) / 10}%`, background: progressColor }"
          ></span>
        </span>
      </div>
    </section>
  </div>
</template>

<style scoped>
.timer-dock {
  display: contents;
}

/* 右下 · 全局：番茄钟入口（放在页面切换器左侧，避免与字幕/工具组重叠）。 */
.timer-entry {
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

.timer-entry:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.timer-entry.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.timer-entry__icon {
  width: 19px;
  height: 19px;
}

.timer-entry__dot {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-accent);
}

.timer-caption {
  position: fixed;
  bottom: var(--dock-clearance);
  left: 50%;
  z-index: 55;
  display: flex;
  width: min(460px, calc(100vw - 2 * (var(--dock-width, 248px) + 28px)));
  flex-direction: column;
  border: 1px solid var(--color-glass-border);
  border-radius: 10px;
  background: rgba(255, 253, 246, 0.74);
  box-shadow: 0 3px 12px rgba(48, 66, 71, 0.12);
  backdrop-filter: blur(9px);
  transform: translateX(-50%);
  pointer-events: auto;
}

.timer-caption.is-expanded {
  background: rgba(255, 253, 246, 0.86);
}

.timer-caption__bar {
  position: relative;
  display: flex;
  height: 52px;
  align-items: center;
  gap: 8px;
  padding: 0 16px;
  overflow: hidden;
  border-radius: 9px;
}

.timer-caption__icon {
  display: flex;
  flex: none;
  width: 18px;
  height: 18px;
  color: var(--color-muted);
}

.timer-caption__icon svg {
  width: 18px;
  height: 18px;
}

.timer-caption__face {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-right: 0;
  border-radius: 8px;
  background: radial-gradient(ellipse at center, rgba(255, 255, 255, 0.52), rgba(255, 255, 255, 0) 72%);
}

.timer-caption__clock {
  color: var(--color-ink);
  font-family: 'Cascadia Mono', 'Consolas', 'SFMono-Regular', ui-monospace, monospace;
  font-size: 22px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.5px;
  line-height: 1.1;
}

.timer-caption__breath {
  margin-top: 1px;
  color: var(--color-muted);
  font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif;
  font-size: 10px;
  letter-spacing: 0.4px;
  line-height: 1.1;
}

.timer-caption__phase {
  flex: none;
  width: 34px;
  color: var(--color-muted);
  font-size: 10px;
  text-align: right;
}

.timer-caption__error {
  position: absolute;
  right: 12px;
  bottom: 4px;
  left: 12px;
  margin: 0;
  overflow: hidden;
  color: var(--color-error);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.timer-caption__progress {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 3px;
  background: rgba(48, 66, 71, 0.08);
}

.timer-caption__progress-fill {
  display: block;
  height: 100%;
  border-radius: 0 2px 2px 0;
  transition: width 220ms linear;
}

/* 悬停区：从字幕上方展开，计时数字始终可见。 */
.timer-caption__controls {
  display: flex;
  max-height: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  overflow: hidden;
  border-bottom: 1px solid transparent;
  background: rgba(255, 253, 246, 0.5);
  border-radius: 9px 9px 0 0;
  opacity: 0;
  visibility: hidden;
  transition:
    max-height 160ms ease,
    padding 160ms ease,
    opacity 160ms ease,
    border-color 160ms ease,
    visibility 160ms ease;
}

.timer-caption__controls.is-open {
  max-height: 120px;
  padding: 8px 12px;
  border-bottom-color: var(--color-line-soft);
  opacity: 1;
  visibility: visible;
}

.timer-controls__actions {
  display: flex;
  gap: 4px;
}

.timer-control,
.timer-icon-control {
  min-height: 30px;
  padding: 0 9px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: rgba(255, 253, 246, 0.6);
  color: var(--color-ink);
  font-size: var(--text-aux);
  white-space: nowrap;
  cursor: pointer;
}

.timer-control:hover:not(:disabled),
.timer-icon-control:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.timer-control:disabled,
.timer-icon-control:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.timer-controls__today {
  display: flex;
  flex-direction: column;
  align-items: center;
  color: var(--color-muted);
  font-size: 10px;
  line-height: 1.35;
  white-space: nowrap;
}

.timer-controls__today-value {
  color: var(--color-ink);
  font-size: var(--text-aux);
}

.timer-controls__settings {
  display: flex;
  gap: 3px;
}

.timer-icon-control {
  padding: 0 6px;
}

.timer-icon-control.is-active {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.timer-icon-control__label {
  pointer-events: none;
}

.timer-settings {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-line-soft);
  background: rgba(255, 253, 246, 0.92);
  border-radius: 9px 9px 0 0;
}

.timer-settings__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.timer-settings__title {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-body);
  font-weight: var(--font-weight-semibold);
}

.timer-settings__close {
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--color-muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.timer-settings__close:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.timer-settings__note {
  margin: 0;
  color: var(--color-muted);
  font-size: 10.5px;
  line-height: 1.5;
}

.timer-settings__row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.timer-settings__label {
  min-width: 60px;
  color: var(--color-ink);
  font-size: var(--text-aux);
}

.timer-stepper {
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: rgba(255, 253, 246, 0.7);
  color: var(--color-ink);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.timer-stepper:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.timer-settings__input {
  width: 54px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: 'Cascadia Mono', 'Consolas', monospace;
  font-size: var(--text-aux);
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.timer-settings__unit {
  color: var(--color-muted);
  font-size: 10.5px;
}

.timer-settings__error {
  margin: 0;
  color: var(--color-error);
  font-size: 10.5px;
}

.timer-settings__footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.timer-settings__button {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.timer-settings__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.timer-settings__button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

/* 自然到时轻微弹跳 3–4px、约 520ms；手动结束/跳过不加这个类。 */
.timer-caption.is-bouncing {
  animation: timer-bounce 520ms ease-in-out;
}

@keyframes timer-bounce {
  0% {
    transform: translateX(-50%) translateY(0);
  }
  30% {
    transform: translateX(-50%) translateY(-4px);
  }
  60% {
    transform: translateX(-50%) translateY(0);
  }
  80% {
    transform: translateX(-50%) translateY(-2px);
  }
  100% {
    transform: translateX(-50%) translateY(0);
  }
}

@media (max-width: 1100px) {
  .timer-caption {
    width: min(440px, calc(100vw - 2 * (var(--dock-width, 248px) + 28px)));
  }

  .timer-caption__controls {
    gap: 5px;
    padding: 7px 9px;
  }

  .timer-control,
  .timer-icon-control {
    padding: 0 6px;
  }
}
</style>
