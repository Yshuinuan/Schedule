<script setup lang="ts">
/**
 * 内嵌在助手消息位置的操作预览卡。
 * - 整体确认只提交“pending 且依赖已完成”的步骤；
 * - 已处理行禁用并写原因；失败行可重试；
 * - STALE_VERSION 显示重新预览入口，不自动强写。
 */
import { computed } from 'vue'

import type { AiPlanDto, AiStepDto } from '../../shared/api'
import {
  describePreview,
  stepDisabledReason,
} from '../lib/ai'

interface Props {
  plan: AiPlanDto
  busy: boolean
  stale: boolean
  staleMessage: string | null
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  confirmAll: []
  confirmStep: [step: AiStepDto]
  cancelStep: [step: AiStepDto]
  retryStep: [step: AiStepDto]
  resend: []
}>()

const readyCount = computed(
  () =>
    props.plan.steps.filter(
      (step) => step.state === 'pending' && stepDisabledReason(step, props.plan) === null,
    ).length,
)

const planStateLabel = computed(() => {
  switch (props.plan.state) {
    case 'done':
      return '已完成'
    case 'partial':
      return '部分完成'
    case 'cancelled':
      return '已取消'
    default:
      return '待确认'
  }
})

const stepLabels = { pending: '待确认', running: '执行中', done: '已完成', failed: '失败', cancelled: '已取消' }
const pendingCount = computed(
  () => props.plan.steps.filter((step) => step.state === 'pending').length,
)

function disabledReason(step: AiStepDto): string | null {
  return stepDisabledReason(step, props.plan)
}

function stepDescription(step: AiStepDto) {
  return describePreview(step.preview)
}

function stepActionable(step: AiStepDto): boolean {
  return step.state === 'pending' && disabledReason(step) === null
}
</script>

<template>
  <section class="ai-plan" data-ai-plan :data-plan-id="plan.id" :data-plan-state="plan.state">
    <header class="ai-plan__header">
      <div>
        <p class="ai-plan__title">操作预览</p>
        <p class="ai-plan__summary">
          {{ pendingCount ? pendingCount + ' 项待确认' : planStateLabel }}
        </p>
      </div>
      <button
        v-if="plan.state !== 'done' && plan.state !== 'cancelled'"
        class="ai-plan__confirm"
        data-ai-plan-confirm
        type="button"
        :disabled="busy || stale || readyCount === 0"
        @click="emit('confirmAll')"
      >
        确认全部{{ readyCount > 0 ? `（${readyCount}）` : '' }}
      </button>
    </header>

    <p v-if="stale" class="ai-plan__stale" data-ai-plan-stale>
      {{ staleMessage ?? '目标已被改动，请重新预览' }}。{{ plan.steps.some(step => step.state === 'done') ? '部分操作已完成，请核对后再继续。' : '未执行任何写入，请重新生成预览后再确认。' }}
      <button class="ai-plan__link" data-ai-stale-resend type="button" @click="emit('resend')">
        重新发送
      </button>
    </p>
    <p v-if="error !== null" class="ai-plan__error" data-ai-plan-error>{{ error }}</p>

    <ul class="ai-plan__steps">
      <li
        v-for="step in plan.steps"
        :key="step.id"
        class="ai-step"
        data-ai-step
        :data-step-id="step.id"
        :data-step-state="step.state"
        :data-step-tool="step.tool"
      >
        <div class="ai-step__header">
          <span class="ai-step__ordinal">{{ step.ordinal + 1 }}</span>
          <p class="ai-step__args">{{ step.argsPreview }}</p>
          <span v-if="step.state !== 'done' && step.state !== 'cancelled'" class="ai-step__state" data-ai-step-state>{{ stepLabels[step.state] }}</span>
        </div>

        <div v-if="stepDescription(step).target !== null" class="ai-step__target" data-ai-step-target>
          目标：{{ stepDescription(step).target }}
        </div>
        <div
          v-for="(change, index) in stepDescription(step).changes"
          :key="`${step.id}-change-${index}`"
          class="ai-step__change"
          data-ai-step-change
        >
          <span class="ai-step__change-label">{{ change.label }}</span>
          <span class="ai-step__change-from">{{ change.from }}</span>
          <span class="ai-step__arrow" aria-hidden="true">→</span>
          <span class="ai-step__change-to">{{ change.to }}</span>
        </div>
        <p v-if="stepDescription(step).notes.length > 0" class="ai-step__notes">
          {{ stepDescription(step).notes.join('；') }}
        </p>

        <p v-if="step.errorMessage !== null" class="ai-step__error" data-ai-step-error>
          {{ step.errorMessage }}
        </p>
        <p
          v-if="step.state === 'pending' && disabledReason(step) !== null"
          class="ai-step__disabled-reason"
          data-ai-step-disabled-reason
        >
          {{ disabledReason(step) }}
        </p>

        <div class="ai-step__actions">
          <template v-if="step.state === 'pending'">
            <button
              class="ai-step__button ai-step__button--primary"
              data-ai-step-confirm
              type="button"
              :disabled="busy || stale || !stepActionable(step)"
              @click="emit('confirmStep', step)"
            >
              确认
            </button>
            <button
              class="ai-step__button"
              data-ai-step-cancel
              type="button"
              :disabled="busy"
              @click="emit('cancelStep', step)"
            >
              取消
            </button>
          </template>
          <template v-else-if="step.state === 'failed'">
            <button
              class="ai-step__button"
              data-ai-step-retry
              type="button"
              :disabled="busy"
              @click="emit('retryStep', step)"
            >
              重试
            </button>
          </template>
          <span v-else class="ai-step__done-note" data-ai-step-done-note data-ai-step-state>
            {{ disabledReason(step) ?? '已处理' }}
          </span>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.ai-plan {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  padding: 10px;
  border: 1px solid var(--color-line);
  border-radius: 8px;
  background: rgba(255, 253, 246, 0.94);
  box-shadow: var(--shadow-panel);
}

.ai-plan__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ai-plan__title {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-body);
  font-weight: var(--font-weight-semibold);
}

.ai-plan__summary {
  margin: 2px 0 0;
  color: var(--color-muted);
  font-size: 10.5px;
}

.ai-plan__confirm {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-accent);
  border-radius: 6px;
  background: var(--color-accent);
  color: #fffdf6;
  font-size: var(--text-aux);
  white-space: nowrap;
  cursor: pointer;
}

.ai-plan__confirm:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.ai-plan__stale,
.ai-plan__error {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid rgba(150, 63, 56, 0.4);
  border-radius: 6px;
  background: rgba(255, 247, 246, 0.96);
  color: var(--color-error);
  font-size: 10.5px;
  line-height: 1.55;
}

.ai-plan__link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-accent);
  font-size: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.ai-plan__steps {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ai-step {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: rgba(250, 249, 244, 0.7);
}

.ai-step__header {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.ai-step__ordinal {
  display: inline-flex;
  width: 16px;
  height: 16px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: 10px;
}

.ai-step__args {
  min-width: 0;
  flex: 1;
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.ai-step__state {
  flex: none;
  color: var(--color-muted);
  font-size: 10px;
}

.ai-step__target {
  color: var(--color-muted);
  font-size: 10.5px;
  overflow-wrap: anywhere;
}

.ai-step__change {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-size: 10.5px;
  line-height: 1.5;
}

.ai-step__change-label {
  color: var(--color-muted);
}

.ai-step__change-from {
  color: var(--color-muted);
  text-decoration: line-through;
}

.ai-step__arrow {
  color: var(--color-muted);
}

.ai-step__change-to {
  color: var(--color-ink);
  font-weight: var(--font-weight-semibold);
}

.ai-step__notes,
.ai-step__error,
.ai-step__disabled-reason {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.ai-step__notes {
  color: var(--color-muted);
}

.ai-step__error,
.ai-step__disabled-reason {
  color: var(--color-error);
}

.ai-step__actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

.ai-step__button {
  min-height: 26px;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: 10.5px;
  cursor: pointer;
}

.ai-step__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.ai-step__button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.ai-step__done-note {
  color: var(--color-muted);
  font-size: 10px;
}
</style>
