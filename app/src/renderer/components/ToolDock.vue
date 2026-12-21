<script setup lang="ts">
/** 便签框同时是从白板拖回时的落点。 */
interface Props {
  trayActive: boolean
  trayHighlight: boolean
  trayCount?: number
}

defineProps<Props>()

const emit = defineEmits<{
  create: []
  toggleTray: []
}>()
</script>

<template>
  <div class="tool-dock" data-board-dock role="toolbar" aria-label="白板工具">
    <button class="tool-dock__button" type="button" aria-label="新建" @click="emit('create')">
      <svg class="tool-dock__icon" viewBox="0 0 20 20" aria-hidden="true">
        <path
          d="M10 4.3v11.4M4.3 10h11.4"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
      <span class="tool-dock__tip" aria-hidden="true">新建</span>
    </button>
    <button
      class="tool-dock__button"
      :class="{ 'is-active': trayActive, 'is-drop-target': trayHighlight }"
      :aria-expanded="trayActive"
      data-tray-drop-target
      type="button"
      aria-label="便签框"
      @click="emit('toggleTray')"
    >
      <svg class="tool-dock__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <path d="M2 13 6 4h12l4 9v7H2zm0 0h6l1.5 3h5l1.5-3h6M8 8h8"/>
      </svg>
      <span class="tool-dock__tip" aria-hidden="true">便签框</span>
      <span v-if="trayCount" class="tray-number">{{ String(trayCount).padStart(2, '0') }}</span>
    </button>
  </div>
</template>
