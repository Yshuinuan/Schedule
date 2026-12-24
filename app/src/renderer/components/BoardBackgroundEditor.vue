<script setup lang="ts">
/**
 * 白板背景编辑（D1）：分区绘制/移动/缩放/层级/删除 + 一次保存 + 预设。
 * 编辑时日程和便签保持显示，父组件用 inert 让指针穿透到背景。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { resizeDecor, resizeBackgroundRect, resizeDirections, type BackgroundRect, type ResizeDirection } from '../lib/backgroundGeometry'
import type { Day, ZoneDto } from '../../shared/api'
import { ZONE_COLORS, useBackgroundStore } from '../stores/background'
const props = defineProps<{ day: Day; active: boolean }>()

const store = useBackgroundStore()

const rootEl = ref<HTMLElement | null>(null)
const draftRect = ref<{ x: number; y: number; w: number; h: number } | null>(null)
const presetName = ref('')
const overwriteName = ref<string | null>(null)
const deletePresetId = ref<string | null>(null)

const panelLeft = ref(false)
const busy = computed(() => store.saving || store.decorSaving || store.presetSaving)
const editable = computed(() => store.editOpen && !store.loading && !busy.value)
const activeRect = computed(() => store.tab === 'zone' ? store.selectedZone
  : store.decorEditable ? store.selectedDecor : null)

type Gesture =
  | { kind: 'draw'; startX: number; startY: number }
  | {
      kind: 'zone' | 'decor'
      id: string
      startX: number
      startY: number
      origin: BackgroundRect
      direction?: ResizeDirection
    }

let gesture: Gesture | null = null

function ratio(event: PointerEvent): { x: number; y: number } | null {
  const rect = rootEl.value?.getBoundingClientRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  if (store.tab === "decor") return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  return {
    x: Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1),
    y: Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1),
  }
}

function zoneStyle(zone: ZoneDto): Record<string, string> {
  return {
    left: `${zone.x * 100}%`,
    top: `${zone.y * 100}%`,
    width: `${zone.w * 100}%`,
    height: `${zone.h * 100}%`,
    '--zone-color': zone.color,
  }
}

function decorStyle(entry: { x: number; y: number; w: number; h: number }): Record<string, string> {
  return {
    left: `${entry.x * 100}%`,
    top: `${entry.y * 100}%`,
    width: `${entry.w * 100}%`,
    height: `${entry.h * 100}%`,
  }
}

function listenForDrag(): void {
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp, { once: true })
  window.addEventListener('pointercancel', onPointerCancel, { once: true })
}

function onCanvasPointerDown(event: PointerEvent): void {
  if (!editable.value || event.button !== 0) return
  if (store.tab === 'decor') {
    store.selectDecor(null)
    return
  }
  const point = ratio(event)
  if (!point) return
  store.selectZone(null)
  gesture = { kind: 'draw', startX: point.x, startY: point.y }
  draftRect.value = { x: point.x, y: point.y, w: 0, h: 0 }
  listenForDrag()
}

function startTransform(event: PointerEvent, id: string, direction?: ResizeDirection): void {
  if (!editable.value || event.button !== 0) return
  const point = ratio(event)
  if (!point) return
  if (store.tab === 'decor') {
    if (!store.decorEditable) return
    store.selectDecor(id)
  } else {
    store.selectZone(id)
  }
  const origin = activeRect.value
  if (!origin) return
  gesture = { kind: store.tab, id, direction, startX: point.x, startY: point.y, origin }
  listenForDrag()
}

function onResizeDown(event: PointerEvent, direction: ResizeDirection): void {
  const id = store.tab === 'zone' ? store.selectedId : store.decorSelectedId
  if (id) startTransform(event, id, direction)
}

function onPointerMove(event: PointerEvent): void {
  if (!editable.value || gesture === null) return
  const point = ratio(event)
  if (!point) return
  const dx = point.x - gesture.startX
  const dy = point.y - gesture.startY
  if (gesture.kind === 'draw') {
    draftRect.value = {
      x: Math.min(gesture.startX, point.x),
      y: Math.min(gesture.startY, point.y),
      w: Math.abs(dx),
      h: Math.abs(dy),
    }
    return
  }
  const { origin, direction, id } = gesture
  const patch = direction ? (gesture.kind === "decor" ? resizeDecor : resizeBackgroundRect)(origin, direction, dx, dy)
    : { x: origin.x + dx, y: origin.y + dy }
  if (gesture.kind === 'decor') store.updateDecor(id, patch)
  else store.updateZone(id, patch)
}

function finishGesture(): void {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerCancel)
}

function onPointerUp(): void {
  const draft = draftRect.value
  finishGesture()
  gesture = null
  draftRect.value = null
  if (draft === null) return
  if (draft.w < 0.02 || draft.h < 0.02) return
  store.createZone(draft)
}

function onPointerCancel(): void {
  finishGesture()
  gesture = null
  draftRect.value = null
}

async function onAddDecor(): Promise<void> {
  const picked = await store.pickDecorImage()
  if (picked === null || !editable.value || !store.decorEditable) return
  const rect = rootEl.value?.getBoundingClientRect()
  const canvasWidth = rect?.width || 1000
  const canvasHeight = rect?.height || 600
  const widthRatio = 0.3
  const imageRatio =
    picked.width !== null && picked.height !== null && picked.width > 0 && picked.height > 0
      ? picked.height / picked.width
      : 0.66
  let w = widthRatio
  let h = (widthRatio * canvasWidth * imageRatio) / canvasHeight
  if (h > 0.6) {
    h = 0.6
    w = (h * canvasHeight) / (imageRatio * canvasWidth)
  }
  store.createDecor(picked, {
    x: Math.min(Math.max((1 - w) / 2, 0), 1 - w),
    y: Math.min(Math.max((1 - h) / 2, 0), 1 - h),
    w,
    h,
  })
}

const decorRows = computed(() => [...store.decorEntries].reverse())

async function onSavePreset(): Promise<void> {
  const name = presetName.value.trim()
  if (name === '') return
  if (store.presetNameExists(name) && overwriteName.value !== name) {
    overwriteName.value = name
    return
  }
  if (await store.savePreset(name)) {
    presetName.value = ''
    overwriteName.value = null
  }
}

async function onDeletePreset(id: string): Promise<void> {
  if (store.defaultPresetId === id && deletePresetId.value !== id) {
    deletePresetId.value = id
    return
  }
  if (await store.removePreset(id)) deletePresetId.value = null
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.active || !store.editOpen || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  if (document.querySelector('[aria-modal="true"]')) return
  event.preventDefault()
  store.cancelEdit()
}

watch(() => props.day, day => {
  if (store.editOpen) void store.loadForDay(day)
})

// 页面切换只隐藏编辑区，返回时继续编辑，只有“完成”才提交。
watch(() => [store.editOpen, store.tab, props.day, props.active], () => {
  onPointerCancel()
  if (!store.editOpen) {
    presetName.value = ''
    overwriteName.value = null
    deletePresetId.value = null
  }
})

watch(presetName, () => {
  overwriteName.value = null
})

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  finishGesture()
  window.removeEventListener('keydown', onKeydown)
})

const selected = computed(() => store.selectedZone)
</script>

<template>
  <div ref="rootEl" class="board-bg" data-board-background>
    <!-- 非编辑态：分区只是视觉背景，不接收点击。 -->
    <div v-if="!store.editOpen" class="board-bg__zones" data-board-zones aria-hidden="true">
      <div
        v-for="zone in store.zones"
        :key="zone.id"
        class="board-bg__zone"
        :style="zoneStyle(zone)"
        :data-zone-id="zone.id"
      >
        <span class="board-bg__zone-name">{{ zone.name }}</span>
      </div>
    </div>

    <div v-if="!store.editOpen" class="board-bg__decor" data-board-decor aria-hidden="true">
      <img
        v-for="entry in store.decorEntries"
        :key="entry.decorId"
        class="board-bg__decor-image"
        :style="decorStyle(entry)"
        :src="entry.url"
        alt=""
        draggable="false"
        :data-decor-id="entry.decorId"
      />
    </div>

    <!-- 编辑时装饰仍在日程和便签下方，选框和控制面板在上方。 -->
    <div v-if="store.editOpen" class="board-bg__editor" data-board-background-editor>
      <div
        class="board-bg__canvas"
        :class="{ 'is-decor': store.tab === 'decor', 'is-readonly': !store.decorEditable }"
        data-zone-create-layer
        @pointerdown="onCanvasPointerDown"
      >
        <div
          v-for="zone in store.zones"
          :key="zone.id"
          class="board-bg__edit-zone"
          :class="{ 'is-selected': store.tab === 'zone' && store.selectedId === zone.id }"
          :style="zoneStyle(zone)"
          :data-edit-zone-id="zone.id"
          @pointerdown.stop.prevent="startTransform($event, zone.id)"
        >
          <span class="board-bg__zone-name">{{ zone.name }}</span>
        </div>
        <div
          v-for="entry in store.decorEntries"
          :key="entry.decorId"
          class="board-bg__edit-decor"
          :style="decorStyle(entry)"
          :data-edit-decor-id="entry.decorId"
          @pointerdown.stop.prevent="startTransform($event, entry.decorId)"
        >
          <img class="board-bg__decor-image" :src="entry.url" alt="" draggable="false" />
        </div>
        <div v-if="activeRect" class="board-bg__selection" :style="decorStyle(activeRect)">
          <span
            v-for="direction in resizeDirections"
            :key="direction"
            class="board-bg__handle"
            :class="'handle-' + direction"
            :data-decor-resize="store.tab === 'decor' ? direction : undefined"
            :data-zone-resize="store.tab === 'zone' ? direction : undefined"
            :style="{ cursor: direction + '-resize' }"
            @pointerdown.stop.prevent="onResizeDown($event, direction)"
          ></span>
        </div>
        <div
          v-if="draftRect !== null"
          class="board-bg__draft"
          :style="{
            left: `${draftRect.x * 100}%`,
            top: `${draftRect.y * 100}%`,
            width: `${draftRect.w * 100}%`,
            height: `${draftRect.h * 100}%`,
          }"
          data-zone-draft
        ></div>
      </div>

      <aside class="board-bg__panel" :class="{ 'is-left': panelLeft }" data-bg-panel @pointerdown.stop>
        <header class="board-bg__header">
          <h2 class="board-bg__title">编辑背景
            <button type="button" class="board-bg__switch" data-bg-panel-side @click="panelLeft = !panelLeft">
              {{ panelLeft ? '移至右侧 →' : '← 移至左侧' }}
            </button>
          </h2>
          <div class="board-bg__tabs" role="tablist">
            <button
              class="board-bg__tab"
              :class="{ 'is-active': store.tab === 'decor' }"
              data-bg-tab="decor"
              type="button"
              @click="store.setTab('decor')"
            >
              装饰
            </button>
            <button
              class="board-bg__tab"
              :class="{ 'is-active': store.tab === 'zone' }"
              data-bg-tab="zone"
              type="button"
              @click="store.setTab('zone')"
            >
              分区
            </button>
          </div>
        </header>

        <div v-if="store.tab === 'decor'" class="board-bg__body" :inert="!editable" data-bg-decor-tab>
          <p v-if="store.decorLoading" class="board-bg__hint" data-decor-loading>正在读取装饰…</p>
          <p v-else-if="store.decorError !== null" class="board-bg__error" data-decor-error>
            {{ store.decorError }}
          </p>
          <p v-if="!store.decorEditable" class="board-bg__warn" data-decor-readonly>
            装饰可在今日白板调整；当前日期只读。
          </p>
          <template v-else>
            <button class="board-bg__button" data-decor-add type="button" @click="onAddDecor">
              添加图片
            </button>
            <p class="board-bg__hint" data-decor-shared-note>
              图片可以移出板边。拖边调整宽或高，拖角等比缩放。完成后从今天起生效。
            </p>
          </template>
          <p v-if="store.decorEntries.length === 0" class="board-bg__hint" data-decor-empty>
            还没有装饰图片
          </p>
          <ul v-else class="board-bg__presets" data-decor-list>
            <li
              v-for="entry in decorRows"
              :key="entry.decorId"
              class="board-bg__decor-row"
              :class="{ 'is-selected': store.decorSelectedId === entry.decorId }"
              data-decor-row
              :data-decor-row-id="entry.decorId"
              @click="store.selectDecor(entry.decorId)"
            >
              <img class="board-bg__decor-thumb" :src="entry.url" alt="" />
              <span class="board-bg__preset-name">装饰</span>
              <div class="board-bg__row">
                <button class="board-bg__button" data-decor-up type="button" :disabled="!store.decorEditable" @click.stop="store.moveDecor(entry.decorId, 1)">
                  上移
                </button>
                <button class="board-bg__button" data-decor-down type="button" :disabled="!store.decorEditable" @click.stop="store.moveDecor(entry.decorId, -1)">
                  下移
                </button>
                <button
                  class="board-bg__button board-bg__button--danger"
                  data-decor-delete
                  type="button"
                  :disabled="!store.decorEditable"
                  @click.stop="store.removeDecor(entry.decorId)"
                >
                  删除
                </button>
              </div>
            </li>
          </ul>
          <p v-if="store.decorNotice !== null" class="board-bg__notice" data-decor-notice>
            {{ store.decorNotice }}
          </p>
        </div>

        <div v-else class="board-bg__body" :inert="!editable" data-bg-zone-tab>
          <p v-if="store.loading" class="board-bg__hint" data-bg-loading>正在读取分区…</p>
          <p v-else class="board-bg__hint" data-bg-hint>
            在空白处拖动画分区，拖动分区移动，拖动边角调整大小。
          </p>
          <p v-if="store.error !== null" class="board-bg__error" data-bg-error>
            {{ store.error }}
          </p>
          <p v-if="store.notice !== null" class="board-bg__notice" data-bg-notice>
            {{ store.notice }}
          </p>

          <section v-if="selected !== null" class="board-bg__section" data-zone-selected>
            <h3 class="board-bg__section-title">选中分区</h3>
            <label class="board-bg__field">
              <span class="board-bg__label">名称</span>
              <input
                class="board-bg__input"
                data-zone-name
                type="text"
                maxlength="50"
                :value="selected.name"
                @input="store.updateZone(selected.id, { name: ($event.target as HTMLInputElement).value })"
              />
            </label>
            <div class="board-bg__colors" data-zone-colors>
              <button
                v-for="color in ZONE_COLORS"
                :key="color"
                class="board-bg__color"
                :class="{ 'is-active': selected.color === color }"
                :style="{ background: color }"
                :data-zone-color="color"
                type="button"
                :aria-label="`颜色 ${color}`"
                @click="store.updateZone(selected.id, { color })"
              ></button>
            </div>
            <div class="board-bg__row">
              <button class="board-bg__button" data-zone-front type="button" @click="store.moveZone(selected.id, 1)">
                前移一层
              </button>
              <button class="board-bg__button" data-zone-back type="button" @click="store.moveZone(selected.id, -1)">
                后移一层
              </button>
              <button class="board-bg__button board-bg__button--danger" data-zone-delete type="button" @click="store.removeZone(selected.id)">
                删除分区
              </button>
            </div>
          </section>

          <section class="board-bg__section" data-preset-section>
            <h3 class="board-bg__section-title">预设</h3>
            <div class="board-bg__row">
              <input
                v-model="presetName"
                class="board-bg__input"
                data-preset-name
                type="text"
                maxlength="50"
                placeholder="预设名称"
              />
              <button class="board-bg__button" data-preset-save type="button" :disabled="store.presetSaving" @click="onSavePreset">
                存为预设
              </button>
            </div>
            <p v-if="overwriteName !== null" class="board-bg__warn" data-preset-overwrite>
              已有同名预设「{{ overwriteName }}」，保存会覆盖它。
              <button class="board-bg__button" data-preset-overwrite-yes type="button" @click="onSavePreset">
                确认覆盖
              </button>
            </p>
            <p class="board-bg__hint">应用预设只替换当天分区，不影响其它日期与便签位置。</p>
            <p v-if="store.presetsLoading" class="board-bg__hint">正在读取预设…</p>
            <p v-else-if="store.presetError !== null" class="board-bg__error" data-preset-error>
              {{ store.presetError }}
            </p>
            <p v-else-if="store.presets.length === 0" class="board-bg__hint" data-preset-empty>
              还没有预设；先拖出分区再存为预设。
            </p>
            <ul v-else class="board-bg__presets" data-preset-list>
              <li v-for="preset in store.presets" :key="preset.id" class="board-bg__preset" data-preset-row>
                <span class="board-bg__preset-name">
                  {{ preset.name }}
                  <span v-if="store.defaultPresetId === preset.id" class="board-bg__badge" data-preset-default-badge>
                    默认
                  </span>
                </span>
                <div class="board-bg__row">
                  <button class="board-bg__button" data-preset-apply type="button" @click="store.applyPreset(preset.id)">
                    应用
                  </button>
                  <button
                    class="board-bg__button"
                    data-preset-default
                    type="button"
                    @click="store.setDefaultPreset(preset.id)"
                  >
                    设为默认
                  </button>
                  <button
                    class="board-bg__button board-bg__button--danger"
                    data-preset-delete
                    type="button"
                    @click="onDeletePreset(preset.id)"
                  >
                    删除
                  </button>
                </div>
                <p v-if="deletePresetId === preset.id" class="board-bg__warn" data-preset-delete-confirm>
                  这是默认预设，删除会清空默认。确认删除？
                  <button class="board-bg__button board-bg__button--danger" data-preset-delete-yes type="button" @click="onDeletePreset(preset.id)">
                    确认删除
                  </button>
                </p>
              </li>
            </ul>
            <p class="board-bg__hint" data-default-preset-note>
              设为新白板默认只影响尚未建立的白板，不改历史板。
            </p>
            <button
              v-if="store.defaultPresetId !== null"
              class="board-bg__button"
              data-preset-clear-default
              type="button"
              @click="store.setDefaultPreset(null)"
            >
              清除默认（{{ store.defaultPresetName }}）
            </button>
          </section>
        </div>

        <footer class="board-bg__footer">
          <button class="board-bg__button" data-bg-cancel type="button" :disabled="busy" @click="store.cancelEdit()">
            取消
          </button>
          <button class="board-bg__button board-bg__button--primary" data-bg-finish type="button" :disabled="!editable" @click="store.finishEdit()">
            {{ store.saving ? '保存中…' : '完成' }}
          </button>
        </footer>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.board-bg {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.board-bg__zones {
  position: absolute;
  inset: 0;
  z-index: 0;
}

.board-bg__zone,
.board-bg__edit-zone {
  position: absolute;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--zone-color) 77%, #30424748);
  border-radius: 3px;
  background: color-mix(in srgb, var(--zone-color) 10%, transparent);
}

.board-bg__zone-name {
  display: flex;
  align-items: center;
  gap: 6px;
  text-shadow: var(--glass-print);
  padding: 4px 8px;
  color: var(--color-ink);
  font-weight: 600;
  font-size: var(--text-aux);
}

.board-bg__zone-name::before {
  content: '';
  width: 6px;
  height: 6px;
  background: color-mix(in srgb, var(--zone-color) 60%, var(--color-ink));
}

.board-bg__decor {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}

.board-bg__decor-image {
  position: absolute;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
  pointer-events: none;
  user-select: none;
}

.board-bg__edit-decor {
  position: absolute;
  z-index: 3;
  cursor: move;
  pointer-events: auto;
  touch-action: none;
}

.board-bg__canvas.is-decor { cursor: default; }
.board-bg__canvas.is-decor .board-bg__edit-zone,
.board-bg__canvas:not(.is-decor) .board-bg__edit-decor,
.board-bg__canvas.is-readonly .board-bg__edit-decor { pointer-events: none; }
.board-bg__canvas:not(.is-decor) .board-bg__edit-decor { opacity: .55; }

.board-bg__selection {
  position: absolute;
  z-index: 6;
  pointer-events: none;
  outline: 1px solid #22272a;
  box-shadow: inset 0 0 0 1px white;
}
.board-bg__handle {
  position: absolute;
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  transform: translate(-50%, -50%);
  touch-action: none;
  pointer-events: auto;
}
.board-bg__handle::before {
  content: '';
  width: 9px;
  height: 9px;
  background: #fff;
  border: 2px solid #22272a;
  box-shadow: 0 0 0 1px #ffffffad;
}
.board-bg__handle:hover::before { background: var(--signal); }
.handle-nw, .handle-w, .handle-sw { left: 0; }
.handle-n, .handle-s { left: 50%; }
.handle-ne, .handle-e, .handle-se { left: 100%; }
.handle-nw, .handle-n, .handle-ne { top: 0; }
.handle-w, .handle-e { top: 50%; }
.handle-sw, .handle-s, .handle-se { top: 100%; }

.board-bg__decor-row {
  display: grid;
  grid-template-columns: 28px 1fr;
  gap: 4px;
  align-items: center;
  padding: 4px 6px;
  border: 1px solid var(--color-line-soft);
  border-radius: 5px;
  cursor: pointer;
}

.board-bg__decor-row.is-selected {
  border-color: var(--color-accent);
}

.board-bg__decor-row > .board-bg__row {
  grid-column: 1 / -1;
}

.board-bg__decor-thumb {
  width: 26px;
  height: 22px;
  border-radius: 3px;
  object-fit: cover;
}

/* 与白板共用层叠上下文：装饰 3、日程 4、便签 5、选框 6、面板 30。 */
.board-bg__editor {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.board-bg__canvas {
  position: absolute;
  inset: 0;
  background: rgba(22, 32, 28, 0.06);
  cursor: crosshair;
  pointer-events: auto;
  touch-action: none;
}

.board-bg__edit-zone {
  z-index: 1;
  cursor: move;
  pointer-events: auto;
  touch-action: none;
}

.board-bg__edit-zone.is-selected {
  border: 2px solid var(--color-accent);
  box-shadow: 0 0 0 2px rgba(247, 245, 236, 0.85);
}

.board-bg__draft {
  position: absolute;
  z-index: 2;
  border: 2px dashed var(--color-accent);
  background: rgba(247, 245, 236, 0.35);
}

.board-bg__panel {
  position: absolute;
  top: 10px;
  right: 10px;
  bottom: var(--board-clearance);
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: min(260px, calc(100% - 20px));
  overflow: hidden;
  border: 1px solid var(--color-glass-border);
  border-radius: var(--radius-panel);
  background: var(--color-glass-fill);
  backdrop-filter: blur(10px);
  box-shadow: var(--shadow-panel);
  pointer-events: auto;
}

.board-bg__panel.is-left { left: 10px; right: auto; }
.board-bg__switch {
  margin-left: auto;
  padding: 4px 6px;
  background: transparent;
  border: 0;
  font-size: var(--text-aux);
  cursor: pointer;
}
.board-bg__switch:hover { background: var(--signal); }

.board-bg__header,
.board-bg__footer {
  flex: none;
}

.board-bg__header {
  padding: 10px 12px 6px;
  border-bottom: 1px solid var(--color-line-soft);
}

.board-bg__title {
  display: flex;
  align-items: center;
  margin: 0 0 6px;
  color: var(--color-ink);
  font-size: var(--text-body);
}

.board-bg__tabs {
  display: flex;
  gap: 4px;
}

.board-bg__tab {
  flex: 1;
  min-height: var(--hit-area-min);
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
  cursor: pointer;
}

.board-bg__tab.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.board-bg__body {
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
}

.board-bg__body > * {
  flex-shrink: 0;
}

.board-bg__hint {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.board-bg__error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-aux);
}

.board-bg__notice {
  margin: 0;
  color: var(--color-accent);
  font-size: var(--text-aux);
}

.board-bg__warn {
  margin: 0;
  padding: 5px 6px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: rgba(243, 227, 195, 0.6);
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.board-bg__section {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 6px;
  border-top: 1px solid var(--color-line-soft);
}

.board-bg__section-title {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-aux);
  font-weight: var(--font-weight-semibold);
}

.board-bg__field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.board-bg__label {
  color: var(--color-muted);
  font-size: 10px;
}

.board-bg__input {
  min-width: 0;
  flex: 1;
  min-height: var(--hit-area-min);
  padding: 4px 7px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
}

.board-bg__colors {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.board-bg__color {
  width: 22px;
  height: 22px;
  border: 1px solid var(--color-line);
  border-radius: 4px;
  cursor: pointer;
}

.board-bg__color.is-active {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.board-bg__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.board-bg__presets {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.board-bg__preset {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 4px 6px;
  border: 1px solid var(--color-line-soft);
  border-radius: 5px;
}

.board-bg__preset-name {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  color: var(--color-ink);
  font-size: var(--text-aux);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.board-bg__badge {
  padding: 0 4px;
  border-radius: 3px;
  background: var(--color-accent);
  color: #fffdf6;
  font-size: 9px;
}

.board-bg__button {
  min-height: var(--hit-area-min);
  padding: 3px 8px;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: transparent;
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
  cursor: pointer;
}

.board-bg__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.board-bg__button--danger {
  color: var(--color-error);
}

.board-bg__button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.board-bg__footer {
  display: flex;
  gap: 5px;
  margin-top: auto;
  padding: 8px 12px 10px;
  border-top: 1px solid var(--color-line-soft);
}

.board-bg__footer .board-bg__button {
  flex: 1;
}
</style>
