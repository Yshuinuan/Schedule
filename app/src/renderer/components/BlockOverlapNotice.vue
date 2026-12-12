<script setup lang="ts">
/**
 * 保存成功后的冲突提示：只提示、可收起，**没有“取消保存”**（R24：系统不替用户改安排）。
 */
import { computed } from 'vue'

import type { BlockOverlapDto } from '../../shared/api'
import { formatOverlapText } from '../lib/calendar'

interface Props {
  overlaps: BlockOverlapDto[]
}

const props = defineProps<Props>()

const emit = defineEmits<{
  dismiss: []
}>()

const lines = computed(() => props.overlaps.map((overlap) => formatOverlapText(overlap)))
</script>

<template>
  <aside class="overlap" data-block-overlap-notice role="status">
    <header class="overlap__header">
      <p class="overlap__saved" data-overlap-saved>已保存</p>
      <button class="overlap__dismiss" data-overlap-dismiss type="button" @click="emit('dismiss')">
        知道了
      </button>
    </header>
    <ul class="overlap__lines">
      <li v-for="(line, index) in lines" :key="index" class="overlap__line" data-overlap-line>
        {{ line }}
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.overlap {
  position: absolute;
  right: 16px;
  top: 16px;
  z-index: 45;
  width: min(340px, calc(100% - 32px));
  padding: 8px var(--space-panel);
  border: 1px solid rgba(150, 63, 56, 0.45);
  border-radius: var(--radius-panel);
  background: rgba(255, 247, 246, 0.95);
  box-shadow: var(--shadow-panel);
}

.overlap__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.overlap__saved {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--text-aux);
  font-weight: var(--font-weight-semibold);
}

.overlap__dismiss {
  min-height: 26px;
  padding: 0 8px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-aux);
  cursor: pointer;
}

.overlap__lines {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}

.overlap__line {
  color: var(--color-error);
  font-size: var(--text-aux);
  line-height: 1.7;
}
</style>
