<script setup lang="ts">
/**
 * 任务单项编辑浮窗；归档项仍使用只读详情。
 *
 * 结构按任务书分区：顶部信息 → 实际投入汇总 → 复盘列表 → 记录投入表单 → 状态操作。
 * 只负责展示与收集输入：状态操作/记录提交都 emit 给页面，由 store 走 BoardDataSource，
 * 成功后由 store 重新拉快照（面板不自行猜状态）。
 */
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'

import type { BoardItemDto, Day, ItemDetailDto, PlanBlockDto, ResourceDto, WorkLogInput } from '../../shared/api'
import { READONLY_BANNER, formatArchiveDeleteConfirm } from '../lib/archive'
import { resourceKindLabel } from '../lib/resource'
import NoteResourcePicker from './NoteResourcePicker.vue'
import {
  blockCrossDay,
  blockDurationMinutes,
  formatBlockTimeLabel,
  validateScheduleForm,
} from '../lib/schedule'
import { statusLabel } from '../lib/taskStatus'
import type { TaskAction, TaskActionTarget } from '../lib/taskStatus'
import { formatDueDay, formatEstimateMin, formatPriority } from '../lib/taskNote'
import { formatDuration, formatWorkDayLabel, validateRecordForm } from '../lib/workLog'

interface Props {
  section?: string
  choices?: ResourceDto[]
  choicesLoading?: boolean
  loading: boolean
  saving: boolean
  error: string | null
  item: BoardItemDto | null
  detail: ItemDetailDto | null
  /** 记录投入表单的默认发生日（当前板日，且 ≤ 今天）。 */
  defaultDay: Day
  boardDay?: Day
  today: Day
  actions: TaskAction[]
  hint: string
  /** 重复实例所属 seriesId（仅 kind==='repeat' 有值）：删除本次要用它。 */
  seriesId?: string | null
  /** 归档项只读：不提供记录/状态/删除本次操作，只展示详情。 */
  readonly?: boolean
  /** 事项关联资源（listForItem）；文件/网址无打开命令时只展示名称与类型。 */
  resources?: ResourceDto[]
  resourcesLoading?: boolean
  resourcesError?: string | null
  /** 打开资源的就地提示（失败原因）。 */
  resourcesMessage?: string | null
  /** 任务端排期保存中/失败原因/成功信号（成功后由父组件递增 token 关闭表单）。 */
  scheduleSaving?: boolean
  scheduleError?: string | null
  scheduleSavedToken?: number
}

const props = withDefaults(defineProps<Props>(), {
  seriesId: null,
  readonly: false,
  resources: () => [],
  resourcesLoading: false,
  resourcesError: null,
  resourcesMessage: null,
  scheduleSaving: false,
  scheduleError: null,
  scheduleSavedToken: 0,
})

const emit = defineEmits<{
  close: []
  pick: [section: string]
  priority: [level: number]
  link: [resourceId: string]
  retryResources: []
  transition: [target: TaskActionTarget]
  record: [input: WorkLogInput]
  skip: []
  restore: []
  delete: []
  unlinkResource: [resourceId: string]
  openResource: [resourceId: string]
  updateDeadline: [dueDay: Day | null, dueTime?: string | null]
  scheduleBlock: [payload: { startLocal: string; endLocal: string }]
}>()

const sections = ['状态', '记录投入', '复盘', '优先级', '关联资源', '期限', '安排到日历']
const show = (...names: string[]) => !props.section || props.readonly || names.includes(props.section)
const picking = computed(() => props.section === '关联资源' && !props.readonly)
function onPanelContextMenu(event: MouseEvent): void {
  if (!picking.value) return
  event.stopPropagation()
  event.preventDefault()
}
const reflection = ref('')
function reflect() {
  if (props.saving || !reflection.value.trim()) return
  emit('record', { itemId: itemId.value, workDay: props.defaultDay, outcome: reflection.value.trim() })
}
const skipConfirmOpen = ref(false)
const deleteConfirmOpen = ref(false)
const deleteConfirmText = formatArchiveDeleteConfirm()

const form = reactive({
  workDay: props.defaultDay,
  minutes: '',
  outcome: '',
  difficulty: '',
  nextStep: '',
})

function resetForm(): void {
  form.workDay = props.defaultDay
  form.minutes = ''
  form.outcome = ''
  form.difficulty = ''
  form.nextStep = ''
}

watch(
  () => [props.item?.id, props.defaultDay] as const,
  () => {
    resetForm()
    skipConfirmOpen.value = false
    deleteConfirmOpen.value = false
  },
)

const itemId = computed(() => props.item?.id ?? '')
const recordCheck = computed(() =>
  validateRecordForm(
    itemId.value,
    {
      workDay: form.workDay,
      minutes: form.minutes,
      outcome: form.outcome,
      difficulty: form.difficulty,
      nextStep: form.nextStep,
    },
    props.today,
  ),
)
const canSubmitRecord = computed(() => recordCheck.value.canSubmit && !props.saving)

const workLogs = computed(() => {
  const rows = props.detail?.workLogs ?? []
  if (props.section !== '复盘') return rows
  const day = props.boardDay ?? props.defaultDay
  return [...rows].sort((a,b) => Number(b.workDay === day) - Number(a.workDay === day))
})
const totals = computed(
  () => props.detail?.totals ?? { actualMin: 0, workLogCount: 0, plannedMin: 0 },
)
const plannedBlocks = computed<PlanBlockDto[]>(() => props.detail?.plannedBlocks ?? [])

/* ------------------------- 期限编辑 ------------------------- */
const deadlineEditOpen = ref(false)
const deadlineDraft = ref('')
const timeDraft = ref('')
const deadlineError = ref<string | null>(null)

function beginEditDeadline(): void {
  deadlineDraft.value = props.item?.dueDay ?? ''
  timeDraft.value = props.item?.dueTime ?? ''
  deadlineError.value = null
  deadlineEditOpen.value = true
}

function saveDeadline(): void {
  if (props.saving) return
  if (deadlineDraft.value.trim() === '') {
    deadlineError.value = '请选择日期，或使用「清除期限」'
    return
  }
  deadlineError.value = null
  if (timeDraft.value || props.item?.dueTime) emit('updateDeadline', deadlineDraft.value, timeDraft.value || null)
  else emit('updateDeadline', deadlineDraft.value)
  deadlineEditOpen.value = false
}

function clearDeadline(): void {
  if (props.saving) return
  deadlineError.value = null
  deadlineEditOpen.value = false
  emit('updateDeadline', null)
}

/* ------------------------- 任务端排期 ------------------------- */
const scheduleOpen = ref(false)
const scheduleDay = ref(props.defaultDay)
const scheduleStart = ref('09:00')
const scheduleEnd = ref('10:00')
const scheduleErrorLocal = ref<string | null>(null)

const scheduleCheck = computed(() =>
  validateScheduleForm(
    {
      day: scheduleDay.value,
      startTime: scheduleStart.value,
      endTime: scheduleEnd.value,
    },
    itemId.value,
  ),
)
const canSubmitSchedule = computed(() => scheduleCheck.value.canSubmit && !props.scheduleSaving)
const scheduleDisplayError = computed(
  () => scheduleErrorLocal.value ?? props.scheduleError ?? (scheduleCheck.value.canSubmit ? null : scheduleCheck.value.error),
)

watch(
  [() => props.item?.id, () => props.section],
  () => {
    deadlineEditOpen.value = props.section === '期限'
    deadlineDraft.value = props.item?.dueDay ?? ''
    timeDraft.value = props.item?.dueTime ?? ''
    deadlineError.value = null
    scheduleOpen.value = props.section === '安排到日历'
    scheduleDay.value = props.defaultDay
    scheduleStart.value = '09:00'
    scheduleEnd.value = '10:00'
    scheduleErrorLocal.value = null
  },
  { immediate: true },
)

watch(
  () => props.scheduleSavedToken,
  () => {
    if (scheduleOpen.value) {
      scheduleOpen.value = false
      scheduleErrorLocal.value = null
    }
  },
)

function toggleSchedule(): void {
  scheduleOpen.value = !scheduleOpen.value
  scheduleErrorLocal.value = null
  if (scheduleOpen.value) {
    scheduleDay.value = props.defaultDay
    scheduleStart.value = '09:00'
    scheduleEnd.value = '10:00'
  }
}

function submitSchedule(): void {
  const check = scheduleCheck.value
  if (!check.canSubmit || check.input === null || props.scheduleSaving) {
    scheduleErrorLocal.value = check.error
    return
  }
  scheduleErrorLocal.value = null
  emit('scheduleBlock', check.input)
}

function submitRecord(): void {
  const input = recordCheck.value.input
  if (input === null || props.saving) return
  emit('record', input)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}

function confirmSkip(): void {
  if (props.seriesId === null || props.saving) return
  skipConfirmOpen.value = false
  emit('skip')
}

function confirmDelete(): void {
  if (props.saving) return
  deleteConfirmOpen.value = false
  emit('delete')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <aside class="task-detail" :class="{ 'task-float': section && !readonly, 'resource-float': picking }"
    data-detail-panel :aria-label="section || '任务详情'" @contextmenu="onPanelContextMenu">
    <header class="task-detail__header">
      <strong v-if="section && !readonly" class="task-section-name">{{ section }}</strong>
      <h2 class="task-detail__title" data-detail-title>
        {{ item === null ? '任务详情' : item.title || item.bodyMd.slice(0, 40) || '便签' }}
      </h2>
      <button class="task-detail__close" data-detail-close type="button" aria-label="关闭详情" @click="emit('close')">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M6 6l8 8M14 6l-8 8"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </header>

    <div class="task-detail__body">
      <div v-if="readonly" class="task-detail__archive" data-detail-archive-actions>
        <p class="task-detail__readonly" data-detail-readonly>{{ READONLY_BANNER }}</p>
        <p class="task-detail__archive-hint" data-restore-hint>
          恢复后它会回到活动集；已完成或已取消的会变回「待处理」，投入与复盘保留
        </p>
        <div class="task-detail__archive-buttons">
          <button
            class="task-detail__button"
            data-restore-button
            type="button"
            :disabled="saving"
            @click="emit('restore')"
          >
            恢复到活动集
          </button>
          <button
            class="task-detail__button task-detail__button--danger"
            data-delete-button
            type="button"
            :disabled="saving"
            @click="deleteConfirmOpen = true"
          >
            删除
          </button>
        </div>
        <div v-if="deleteConfirmOpen" class="task-detail__confirm" data-delete-confirm>
          <p class="task-detail__confirm-text" data-delete-confirm-text>
            {{ deleteConfirmText }}
          </p>
          <div class="task-detail__confirm-actions">
            <button
              class="task-detail__button"
              data-delete-cancel
              type="button"
              @click="deleteConfirmOpen = false"
            >
              取消
            </button>
            <button
              class="task-detail__button task-detail__button--danger"
              data-delete-confirm-yes
              type="button"
              :disabled="saving"
              @click="confirmDelete"
            >
              删除
            </button>
          </div>
        </div>
      </div>
      <p v-if="loading" class="task-detail__state" data-detail-loading>正在读取详情…</p>
      <p v-if="error !== null" class="task-detail__error" data-detail-error>{{ error }}</p>
      <p v-if="item === null && !loading && error === null" class="task-detail__state">
        任务信息缺失，请关闭后重试。
      </p>

      <template v-if="item !== null">
        <nav v-if="section === '属性' && !readonly" class="attribute-menu">
          <button v-for="tab in (item.kind === 'plain' ? sections.slice(0,-1) : sections)" :key="tab" type="button" :disabled="saving" :aria-pressed="section === tab" @click="emit('pick',tab)">{{ tab }}</button>
        </nav>
        <section v-if="section === '优先级' && !readonly" class="task-detail__section">
          <div class="priority-list" aria-label="设置优先级">
            <button v-for="level in [3, 2, 1, 0]" :key="level" type="button" :disabled="saving"
              :data-priority="level" :aria-pressed="(item.priority ?? 0) === level"
              @click="emit('priority', level)">
              <span class="priority-mark" aria-hidden="true"><i v-for="i in 3" :key="i" :class="{ filled: i <= level }"></i></span>
              {{ formatPriority(level) }}
              <svg v-if="(item.priority ?? 0) === level" width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <path d="M3 9l4 4 8-9" stroke="currentColor" stroke-width="2"/>
              </svg>
            </button>
          </div>
        </section>
        <section v-if="show('状态')" class="task-detail__section">
          <div class="task-detail__status-row">
            <span
              class="task-detail__status"
              :class="`is-${item.statusOnDay}`"
              data-detail-status
            >
              {{ item.statusOnDay === 'pending' && section ? '未完成' : statusLabel(item.statusOnDay) }}
            </span>
            <span v-if="item.statusChangeDay !== null" class="task-detail__status-day">
              变更于 {{ formatWorkDayLabel(item.statusChangeDay) }}
            </span>
          </div>
          <p
            v-if="item.kind === 'repeat'"
            class="task-detail__rule"
            data-detail-repeat-rule
          >
            重复规则 · {{ item.repeatLabel ?? '自定义' }}
          </p>
          <dl v-if="!section || readonly" class="task-detail__meta">
            <div class="task-detail__meta-row">
              <dt>截止日期</dt>
              <dd>{{ formatDueDay(item.dueDay) }} {{ item.dueTime }}</dd>
            </div>
            <div class="task-detail__meta-row">
              <dt>优先级</dt>
              <dd>{{ formatPriority(item.priority) }}</dd>
            </div>
          </dl>
        </section>

        <NoteResourcePicker v-if="picking" :choices="choices ?? []" :linked="resources"
          :loading="loading || resourcesLoading || !!choicesLoading" :saving="saving"
          :error="resourcesError || resourcesMessage"
          @link="emit('link', $event)" @unlink="emit('unlinkResource', $event)"
          @open="emit('openResource', $event)" @retry="emit('retryResources')" />
        <section v-else-if="!readonly && !section" class="task-detail__section" data-detail-resources>
          <h3 class="task-detail__section-title">关联资源</h3>
          <p v-if="resourcesLoading" class="task-detail__empty" data-detail-resources-loading>
            正在读取关联资源…
          </p>
          <p v-else-if="resourcesError !== null" class="task-detail__error" data-detail-resources-error>
            {{ resourcesError }}
          </p>
          <p v-else-if="resources.length === 0" class="task-detail__empty" data-detail-resources-empty>
            尚未关联资源
          </p>
          <ul v-else class="task-detail__resources" data-detail-resource-list>
            <li
              v-for="resource in resources"
              :key="resource.id"
              class="task-detail__resource"
              data-detail-resource
              :data-resource-id="resource.id"
            >
              <div class="task-detail__resource-main">
                <p class="task-detail__resource-name">{{ resource.name }}</p>
                <p class="task-detail__resource-meta">
                  {{ resourceKindLabel(resource.kind) }}
                  <span
                    v-if="resource.kind === 'markdown'"
                    class="task-detail__resource-open-note"
                    data-detail-resource-open-note
                  >
                    在全文窗查看
                  </span>
                </p>
              </div>
              <button
                v-if="resource.kind !== 'markdown'"
                class="task-detail__button"
                data-detail-resource-open
                type="button"
                :disabled="saving"
                @click="emit('openResource', resource.id)"
              >
                {{ resource.kind === 'file' ? '打开副本' : '打开链接' }}
              </button>
              <button
                class="task-detail__button"
                data-detail-resource-unlink
                type="button"
                :disabled="saving"
                @click="emit('unlinkResource', resource.id)"
              >
                解除
              </button>
            </li>
          </ul>
          <p
            v-if="resourcesMessage !== null"
            class="task-detail__error"
            data-detail-resource-message
          >
            {{ resourcesMessage }}
          </p>
        </section>

        <section v-if="show('记录投入','复盘')" class="task-detail__section">
          <div class="task-detail__totals" data-detail-totals>
            <span data-detail-total-estimate>预计 · {{ formatEstimateMin(item.estimateMin) }}</span>
            <span data-detail-total-planned>已安排 · {{ formatDuration(totals.plannedMin) }}</span>
            <span data-detail-total-min data-detail-total-actual>
              实际投入 · {{ formatDuration(totals.actualMin) }}
            </span>
            <span data-detail-total-count>投入次数 · {{ totals.workLogCount }}</span>
          </div>
        </section>

        <section v-if="!readonly && show('期限')" class="task-detail__section" data-detail-deadline>
          <h3 class="task-detail__section-title">期限</h3>
          <p class="task-detail__deadline" data-detail-deadline-current>
            当前：{{ formatDueDay(item.dueDay) }} {{ item.dueTime }}
          </p>
          <div class="task-detail__deadline-actions">
            <button
              v-if="!deadlineEditOpen" class="task-detail__button"
              data-detail-deadline-edit
              type="button"
              :disabled="saving"
              @click="beginEditDeadline"
            >
              {{ item.dueDay === null ? '设置日期' : '修改日期' }}
            </button>
            <button
              v-if="item.dueDay !== null"
              class="task-detail__button"
              data-detail-deadline-clear
              type="button"
              :disabled="saving"
              @click="clearDeadline"
            >
              清除期限
            </button>
          </div>
          <div v-if="deadlineEditOpen" class="task-detail__deadline-form" data-detail-deadline-form>
            <input
              v-model="deadlineDraft"
              class="task-detail__input"
              data-detail-deadline-input
              type="date"
              aria-label="截止日期"
            />
            <input type="time" v-model="timeDraft" data-detail-deadline-time class="task-detail__input"
              aria-label="截止时刻（可选）" :disabled="saving" />
            <div class="time-hint">
              <button v-if="timeDraft" type="button" @click="timeDraft = ''" class="task-detail__button">改为全天</button>
              <span v-else>时刻可选，留空按全天提醒</span>
            </div>
            <button class="task-detail__button" data-detail-deadline-cancel type="button" @click="deadlineEditOpen = false">
              取消
            </button>
            <button
              class="task-detail__button task-detail__button--primary"
              data-detail-deadline-save
              type="button"
              :disabled="saving"
              @click="saveDeadline"
            >
              保存期限
            </button>
          </div>
          <p v-if="deadlineError !== null" class="task-detail__error" data-detail-deadline-error>
            {{ deadlineError }}
          </p>
        </section>

        <section v-if="show('安排到日历') && item.kind !== 'plain'" class="task-detail__section" data-detail-planned-blocks>
          <h3 class="task-detail__section-title">已安排时间</h3>
          <p v-if="plannedBlocks.length === 0" class="task-detail__empty" data-detail-blocks-empty>
            尚未安排到日历
          </p>
          <ul v-else class="task-detail__blocks" data-detail-block-list>
            <li
              v-for="block in plannedBlocks"
              :key="block.id"
              class="task-detail__block"
              data-detail-block
              :data-block-id="block.id"
              :data-block-cross-day="blockCrossDay(block)"
            >
              <span class="task-detail__block-time">{{ formatBlockTimeLabel(block) }}</span>
              <span v-if="blockCrossDay(block)" class="task-detail__block-cross" data-detail-block-cross>
                跨日
              </span>
              <span class="task-detail__block-duration">
                {{ formatDuration(blockDurationMinutes(block)) }}
              </span>
            </li>
          </ul>
        </section>

        <section v-if="!readonly && item.kind !== 'plain' && show('安排到日历')" class="task-detail__section" data-detail-schedule>
          <h3 class="task-detail__section-title">安排到日历</h3>
          <button
            class="task-detail__button"
            data-detail-schedule-toggle
            type="button"
            @click="toggleSchedule"
          >
            {{ scheduleOpen ? '收起排期' : '安排到日历' }}
          </button>
          <div v-if="scheduleOpen" class="task-detail__schedule" data-detail-schedule-form>
            <label class="task-detail__field">
              <span class="task-detail__label">日期</span>
              <input
                v-model="scheduleDay"
                class="task-detail__input"
                data-detail-schedule-day
                type="date"
              />
            </label>
            <label class="task-detail__field">
              <span class="task-detail__label">开始</span>
              <input
                v-model="scheduleStart"
                class="task-detail__input"
                data-detail-schedule-start
                type="time"
              />
            </label>
            <label class="task-detail__field">
              <span class="task-detail__label">结束</span>
              <input
                v-model="scheduleEnd"
                class="task-detail__input"
                data-detail-schedule-end
                type="time"
              />
            </label>
            <p
              v-if="scheduleDisplayError !== null"
              class="task-detail__error"
              data-detail-schedule-error
            >
              {{ scheduleDisplayError }}
            </p>
            <div class="task-detail__deadline-actions">
              <button
                class="task-detail__button"
                data-detail-schedule-cancel
                type="button"
                @click="scheduleOpen = false"
              >
                取消
              </button>
              <button
                class="task-detail__button task-detail__button--primary"
                data-detail-schedule-save
                type="button"
                :disabled="!canSubmitSchedule"
                @click="submitSchedule"
              >
                {{ scheduleSaving ? '保存中…' : '安排' }}
              </button>
            </div>
          </div>
        </section>

        <section v-if="show('复盘','完成总结')" class="task-detail__section">
          <h3 class="task-detail__section-title">{{ section === '完成总结' ? '已完成，要写点总结或感想吗？' : '复盘' }}</h3>
          <div v-if="section && !readonly" class="reflection">
            <textarea v-model="reflection" rows="3" class="task-detail__input" aria-label="总结或感想" placeholder="写下感想，或留给下次的提醒…" />
            <button class="task-detail__button" :disabled="saving || !reflection.trim()" @click="reflect">保存感想</button>
            <button v-if="section === '完成总结'" class="task-detail__button" :disabled="saving" @click="emit('close')">跳过</button>
          </div>
          <p v-if="workLogs.length === 0" class="task-detail__empty" data-work-logs-empty>
            尚未复盘
          </p>
          <ul v-else class="task-detail__logs" data-work-logs>
            <li v-for="workLog in workLogs" :key="workLog.id" class="task-detail__log" data-work-log>
              <div class="task-detail__log-head">
                <span>{{ formatWorkDayLabel(workLog.workDay) }}<b v-if="section === '复盘' && workLog.workDay === (boardDay ?? defaultDay)" class="review-day">当日</b></span>
                <span>{{ workLog.minutes === null ? '分钟未填' : formatDuration(workLog.minutes) }}</span>
              </div>
              <p v-if="workLog.activity" class="task-detail__log-line">{{ workLog.activity }}</p>
              <p v-if="workLog.outcome !== ''" class="task-detail__log-line">成果：{{ workLog.outcome }}</p>
              <p v-if="workLog.difficulty !== ''" class="task-detail__log-line">
                困难：{{ workLog.difficulty }}
              </p>
              <p v-if="workLog.nextStep !== ''" class="task-detail__log-line">
                下一步：{{ workLog.nextStep }}
              </p>
            </li>
          </ul>
        </section>

        <section v-if="!readonly && show('记录投入')" class="task-detail__section">
          <h3 class="task-detail__section-title">记录投入</h3>
          <div class="task-detail__grid">
            <div class="task-detail__field">
              <label class="task-detail__label" for="detail-work-day">发生日</label>
              <input
                id="detail-work-day"
                v-model="form.workDay"
                class="task-detail__input"
                type="date"
                :max="today"
                data-record-work-day
              />
              <p v-if="recordCheck.workDayError" class="task-detail__field-error" data-record-error="workDay">
                {{ recordCheck.workDayError }}
              </p>
            </div>
            <div class="task-detail__field">
              <label class="task-detail__label" for="detail-minutes">分钟（可空）</label>
              <input
                id="detail-minutes"
                v-model="form.minutes"
                class="task-detail__input"
                type="number"
                min="0"
                max="1440"
                step="1"
                placeholder="未填"
                data-record-minutes
              />
              <p v-if="recordCheck.minutesError" class="task-detail__field-error" data-record-error="minutes">
                {{ recordCheck.minutesError }}
              </p>
            </div>
          </div>
          <div class="task-detail__field">
            <label class="task-detail__label" for="detail-outcome">成果</label>
            <input
              id="detail-outcome"
              v-model="form.outcome"
              class="task-detail__input"
              type="text"
              placeholder="做到了什么"
              data-record-outcome
            />
          </div>
          <div class="task-detail__field">
            <label class="task-detail__label" for="detail-difficulty">困难</label>
            <input
              id="detail-difficulty"
              v-model="form.difficulty"
              class="task-detail__input"
              type="text"
              placeholder="卡在哪里"
              data-record-difficulty
            />
          </div>
          <div class="task-detail__field">
            <label class="task-detail__label" for="detail-next-step">下一步</label>
            <input
              id="detail-next-step"
              v-model="form.nextStep"
              class="task-detail__input"
              type="text"
              placeholder="下次接着做什么"
              data-record-next-step
            />
          </div>
          <p v-if="recordCheck.contentError" class="task-detail__field-error" data-record-error="content">
            {{ recordCheck.contentError }}
          </p>
          <button
            class="task-detail__button task-detail__button--primary"
            data-record-submit
            type="button"
            :disabled="!canSubmitRecord"
            @click="submitRecord"
          >
            记录投入
          </button>
        </section>

        <section v-if="!readonly && show('状态')" class="task-detail__section">
          <h3 class="task-detail__section-title">状态</h3>
          <div class="task-detail__actions">
            <button v-if="section && item.statusOnDay === 'pending'" class="task-detail__button" :disabled="saving" @click="emit('transition','in_progress')">部分完成</button>
            <button v-if="section && item.statusOnDay === 'in_progress'" class="task-detail__button" :disabled="saving" @click="emit('transition','pending')">改回未完成</button>
            <button
              v-for="action in actions"
              :key="action.kind"
              class="task-detail__button"
              :data-action="action.kind"
              type="button"
              :disabled="saving"
              @click="emit('transition', action.target)"
            >
              {{ section && action.kind === 'complete' ? '完成' : action.label }}
            </button>
          </div>
          <p v-if="!section || readonly" class="task-detail__hint" data-detail-hint>{{ hint }}</p>

          <div v-if="item.kind === 'repeat'" class="task-detail__skip">
            <button
              v-if="!skipConfirmOpen"
              class="task-detail__button task-detail__button--danger"
              data-skip-button
              type="button"
              :disabled="saving || seriesId === null"
              @click="skipConfirmOpen = true"
            >
              删除本次
            </button>
            <div v-else class="task-detail__confirm" data-skip-confirm>
              <p class="task-detail__confirm-text" data-skip-confirm-text>
                删除这一次？后续仍会按规则出现
              </p>
              <div class="task-detail__confirm-actions">
                <button
                  class="task-detail__button"
                  data-skip-cancel
                  type="button"
                  @click="skipConfirmOpen = false"
                >
                  取消
                </button>
                <button
                  class="task-detail__button task-detail__button--danger"
                  data-skip-confirm-yes
                  type="button"
                  :disabled="saving || seriesId === null"
                  @click="confirmSkip"
                >
                  删除本次
                </button>
              </div>
            </div>
            <p v-if="seriesId === null" class="task-detail__hint" data-skip-unavailable>
              缺少重复规则信息，暂时无法删除本次。
            </p>
          </div>
        </section>
      </template>
    </div>
  </aside>
</template>

<style scoped>
.task-detail {
  position: absolute;
  top: 0;
  right: 0;
  bottom: var(--board-clearance);
  z-index: 32;
  display: flex;
  flex-direction: column;
  width: min(380px, 92%);
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  box-shadow: -2px 0 12px rgba(48, 66, 71, 0.1);
  backdrop-filter: blur(10px);
}

.task-detail__header {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  padding: 10px 12px 8px var(--space-panel);
  border-bottom: 1px solid var(--color-line-soft);
}

.task-detail__readonly {
  margin: 0;
  padding: 4px 8px;
  border: 1px dashed var(--color-line);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.8);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
}

/* 归档项轻量操作区：恢复 / 永久删除（只读面板里唯一可操作区域）。 */
.task-detail__archive {
  margin: 8px var(--space-panel) 0;
}

.task-detail__archive-hint {
  margin: 6px 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.task-detail__archive-buttons {
  display: flex;
  gap: 6px;
}

.task-detail__archive-buttons .task-detail__button {
  flex: 1;
}

.task-detail__title {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-detail__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-area-min);
  height: var(--hit-area-min);
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  cursor: pointer;
}

.task-detail__close:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.task-detail__close svg {
  width: 18px;
  height: 18px;
}

.task-detail__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px var(--space-panel) 20px;
}

.task-detail__state {
  margin: 0 0 8px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.task-detail__error {
  margin: 0 0 8px;
  padding: 6px 8px;
  border: 1px solid rgba(150, 63, 56, 0.4);
  border-radius: 6px;
  background: rgba(255, 247, 246, 0.94);
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.task-detail__section {
  margin-bottom: var(--space-group);
}

.task-detail__section-title {
  margin: 0 0 6px;
  color: var(--color-muted);
  font-size: var(--text-aux);
  font-weight: var(--font-weight-semibold);
}

.task-detail__resources {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.task-detail__resource {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.6);
}

.task-detail__resource-main {
  min-width: 0;
  flex: 1;
}

.task-detail__resource-name {
  margin: 0;
  overflow: hidden;
  color: var(--color-ink);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-detail__resource-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 2px 0 0;
  color: var(--color-muted);
  font-size: 10px;
}

.task-detail__resource-open-note {
  color: var(--color-muted);
  opacity: 0.8;
}

.task-detail__status-row {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  margin-bottom: 8px;
}

.task-detail__status {
  padding: 1px 8px;
  border-radius: 10px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: var(--text-aux);
  line-height: 18px;
}

.task-detail__status.is-done {
  background: rgba(53, 101, 89, 0.18);
}

.task-detail__status.is-cancelled {
  background: rgba(48, 66, 71, 0.12);
  color: var(--color-muted);
}

.task-detail__status-day {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.task-detail__meta {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px var(--space-control);
  margin: 8px 0 0;
}

.task-detail__meta-row {
  display: flex;
  gap: 6px;
  min-width: 0;
  font-size: var(--text-aux);
  line-height: 18px;
}

.task-detail__meta-row dt {
  flex: none;
  color: var(--color-muted);
}

.task-detail__meta-row dd {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-detail__totals {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 8px 10px;
  border: 1px solid var(--color-line-soft);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.7);
  font-size: var(--text-body);
}

.task-detail__deadline {
  margin: 0 0 6px;
  color: var(--color-ink);
  font-size: var(--text-aux);
}

.task-detail__deadline-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.task-detail__deadline-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
}

.task-detail__deadline-form .task-detail__input {
  width: auto;
  flex: 1;
  min-width: 130px;
}

.task-detail__deadline-form .task-detail__button--primary {
  width: auto;
  margin-top: 0;
}

.task-detail__blocks {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.task-detail__block {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  padding: 5px 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.6);
  font-size: var(--text-aux);
}

.task-detail__block-time {
  color: var(--color-ink);
  font-family: 'Cascadia Mono', 'Consolas', monospace;
  font-size: var(--text-aux);
}

.task-detail__block-cross {
  padding: 0 4px;
  border: 1px solid var(--color-line);
  border-radius: 3px;
  color: var(--color-muted);
  font-size: 10px;
}

.task-detail__block-duration {
  margin-left: auto;
  color: var(--color-muted);
  font-size: 10px;
}

.task-detail__schedule {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 6px;
  margin-top: 8px;
}

.task-detail__schedule .task-detail__field {
  margin-bottom: var(--board-clearance);
}

.task-detail__schedule .task-detail__error,
.task-detail__schedule .task-detail__deadline-actions {
  grid-column: 1 / -1;
}

.task-detail__schedule .task-detail__button--primary {
  width: auto;
  margin-top: 0;
}

@media (max-width: 1100px) {
  .task-detail__schedule {
    grid-template-columns: 1fr 1fr;
  }
}

.task-detail__empty {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.task-detail__logs {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.task-detail__log {
  padding: 6px 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.5);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.task-detail__log-head {
  display: flex;
  justify-content: space-between;
  gap: var(--space-control);
  color: var(--color-ink);
  font-weight: var(--font-weight-semibold);
}

.task-detail__log-line {
  margin: 2px 0 0;
  color: var(--color-muted);
  overflow-wrap: anywhere;
}

.task-detail__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-control);
}

.task-detail__field {
  margin-bottom: var(--space-control);
}

.task-detail__label {
  display: block;
  margin-bottom: 3px;
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.task-detail__input {
  width: 100%;
  min-height: var(--hit-area-min);
  padding: 5px 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-body);
}

.task-detail__input:focus {
  border-color: var(--color-accent);
  outline: 1px solid var(--color-accent);
}

.task-detail__field-error {
  margin: 3px 0 0;
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.task-detail__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.task-detail__button {
  min-height: var(--hit-area-min);
  padding: 0 14px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
  transition:
    background-color 120ms ease,
    opacity 120ms ease;
}

.task-detail__button:hover:not(:disabled) {
  background: var(--color-hover-fill);
}

.task-detail__button--primary {
  width: 100%;
  margin-top: 2px;
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.task-detail__button--primary:hover:not(:disabled) {
  background: #2d564c;
}

.task-detail__button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.task-detail__hint {
  margin: 6px 0 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}

/* 重复任务：规则标签与「删除本次」二次确认 */
.task-detail__rule {
  margin: 6px 0 0;
  padding: 3px 8px;
  align-self: flex-start;
  border: 1px solid rgba(53, 101, 89, 0.3);
  border-radius: 4px;
  background: rgba(53, 101, 89, 0.08);
  color: var(--color-accent);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.task-detail__skip {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--color-line);
}

.task-detail__button--danger {
  border-color: rgba(150, 63, 56, 0.5);
  color: var(--color-error);
}

.task-detail__button--danger:hover:not(:disabled) {
  background: rgba(150, 63, 56, 0.08);
}

.task-detail__confirm {
  padding: 8px;
  border: 1px solid var(--color-line);
  border-radius: 8px;
  background: rgba(250, 249, 244, 0.85);
}

.task-detail__confirm-text {
  margin: 0 0 8px;
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.6;
}

.task-detail__confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.task-detail.task-float {
  --top: clamp(6px, var(--panel-y, 8%), 30%);
  top:var(--top); bottom:auto; right:auto;
  left:clamp(8px, var(--panel-x, 100%), calc(100% - 362px));
  max-height:calc(100% - var(--top) - 10px); width:min(350px,92%);
  background:#fbfcfb; border:1px solid #24313838; border-top:3px solid #222629;
  box-shadow:0 14px 36px #14242629,0 2px 6px #14242614;
}
.task-float .task-detail__header { padding:8px 10px 8px 16px; gap:12px; }
.task-section-name { display:flex; align-items:center; gap:8px; white-space:nowrap; font-size:15px; }
.task-section-name::before { content:''; width:5px; height:15px; background:var(--signal); transform:skew(-14deg); }
.task-float .task-detail__title { font-weight:400; font-size:12px; color:#647077; }
.task-float .task-detail__body { flex:0 1 auto; padding:13px 15px 15px; }
.task-detail.resource-float {
  left:50%; top:50%; transform:translate(-50%,-50%);
  width:min(790px, 95%); height:min(640px, 94%); max-height:94%;
}
.resource-float .task-detail__body { display:flex; flex-direction:column; flex:1; }
.task-float .task-detail__section:last-child { margin-bottom:0; }
.task-float .task-detail__section > .task-detail__section-title:first-child:not(:has(+.reflection)) { display:none; }
.task-float :is(button, input, select, textarea, .task-detail__log) { border-radius:2px; }
.task-float .task-detail__close { width:28px; height:28px; }
.task-float .task-detail__button { color:#22292c; background:#fff; border-color:#25344338; font-weight:550; }
.task-float :is(.task-detail__button--primary, [data-action="complete"], .reflection button:first-of-type) {
  color:white; background:#22272a; border-color:transparent;
}
.task-float .task-detail__button:hover:not(:disabled) { color:#15191b; background:var(--signal); border-color:transparent; }
.task-float .task-detail__actions { gap:6px; flex-wrap:wrap; }
.task-float .task-detail__actions button { flex:1 0 auto; }
.task-float .task-detail__input { background:#fff; }
.task-float .task-detail__input:focus { outline:1px solid #171c1f; outline-offset:1px; }
.priority-list { display:grid; gap:3px; }
.priority-list button, .attribute-menu button {
  border:0; cursor:pointer; text-align:left; height:35px; display:flex; align-items:center;
  padding:0 12px; gap:14px; background:transparent; font-weight:550; font-size:14px;
}
.priority-list button:not(:disabled):hover,.attribute-menu button:hover { background:#e9edeb; }
.priority-list button[aria-pressed="true"] { background:#202528; color:#fff; }
.priority-list button[aria-pressed="true"]:hover:not(:disabled) { background:#31383c; }
.priority-list svg { margin-left:auto; color:var(--signal); }
.priority-mark { display:flex; align-items:flex-end; gap:2px; }
.priority-mark i { width:4px; height:6px; background:currentColor; opacity:.17; }
.priority-mark i:nth-child(2) { height:10px; }
.priority-mark i:last-child { height:14px; }
.priority-mark i.filled { opacity:1; }
[aria-pressed="true"] .priority-mark { color:var(--signal); }
.reflection { margin-bottom:12px; }
.reflection textarea { width:100%; margin-bottom:6px; resize:vertical; }
.time-hint { width:100%; color:var(--color-muted); font-size:12px; margin:3px 0 6px; }
.review-day { margin-left:6px; padding:1px 4px; background:var(--signal); font-size:11px; color:#222; }
</style>
