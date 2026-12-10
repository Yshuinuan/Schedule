<script setup lang="ts">
/**
 * 便签框：从左侧展开的半透明收纳面板，列出该日不在板上的便签（按 trayOrder）。
 * 面板是覆盖层，展开/收起不改变白板尺寸与卡片坐标（视觉 02 节）；条目按下即开始
 * 拖出，拖动时由 store 让面板自动收起。
 */
import type { ItemDto } from '../../shared/api'
import StickyNoteCard from './StickyNoteCard.vue'

interface Props {
  items: ItemDto[]
  visible: boolean
}

defineProps<Props>()

const emit = defineEmits<{
  startDrag: [item: ItemDto, event: PointerEvent]
  close: []
}>()

function onItemPointerDown(item: ItemDto, event: PointerEvent): void {
  emit('startDrag', item, event)
}
</script>

<template>
  <aside class="note-tray" :class="{ 'is-visible': visible }" aria-label="便签框" :aria-hidden="!visible">
    <header class="note-tray__header">
      <h2 class="note-tray__title">便签框</h2>
      <span class="note-tray__count" aria-label="便签数量">{{ items.length }}</span>
      <button class="note-tray__close" type="button" aria-label="收起便签框" @click="emit('close')">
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
    <p class="note-tray__hint">拖到白板放置 · 拖回图标收纳</p>
    <div class="note-tray__body">
      <p v-if="items.length === 0" class="note-tray__empty">
        框里还没有便签。<br />点左下角「新建」写一张。
      </p>
      <ul v-else class="note-tray__list">
        <li
          v-for="item in items"
          :key="item.id"
          class="note-tray__item"
          @pointerdown="onItemPointerDown(item, $event)"
        >
          <StickyNoteCard :item="item" mode="tray" />
        </li>
      </ul>
    </div>
  </aside>
</template>

<style scoped>
.note-tray {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: var(--tray-width);
  max-width: 80%;
  border-right: 1px solid var(--color-glass-border);
  border-radius: 0 var(--radius-panel) var(--radius-panel) 0;
  background: var(--color-glass-fill);
  box-shadow: 2px 0 12px rgba(48, 66, 71, 0.1);
  backdrop-filter: blur(6px);
  opacity: 0;
  pointer-events: none;
  transform: translateX(-102%);
  transition:
    transform var(--duration-panel) ease-out,
    opacity var(--duration-panel) ease-out;
}

.note-tray.is-visible {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(0);
}

.note-tray__header {
  display: flex;
  align-items: center;
  gap: var(--space-control);
  padding: 10px 12px 8px var(--space-panel);
  border-bottom: 1px solid var(--color-line-soft);
}

.note-tray__title {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-hand);
  font-size: var(--text-panel-title);
  font-weight: var(--font-weight-semibold);
  letter-spacing: 0.5px;
}

.note-tray__count {
  min-width: 20px;
  padding: 0 5px;
  border-radius: 10px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: var(--text-aux);
  line-height: 18px;
  text-align: center;
}

.note-tray__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-area-min);
  height: 32px;
  margin-left: auto;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-muted);
  cursor: pointer;
}

.note-tray__close:hover {
  background: var(--color-hover-fill);
  color: var(--color-ink);
}

.note-tray__close svg {
  width: 18px;
  height: 18px;
}

.note-tray__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px var(--space-group) 12px var(--space-panel);
}

.note-tray__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.note-tray__item {
  cursor: grab;
  touch-action: none;
}

.note-tray__item:active {
  cursor: grabbing;
}

.note-tray__empty {
  margin: 24px 0 0;
  color: var(--color-muted);
  font-size: var(--text-body);
  line-height: var(--line-height-body);
  text-align: center;
}

.note-tray__hint {
  margin: 0;
  padding: 6px var(--space-panel) 8px;
  border-bottom: 1px solid var(--color-line-soft);
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.6;
}
</style>
