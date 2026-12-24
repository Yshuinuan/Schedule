<script setup lang="ts">
/**
 * 独立设置页（Q27）：白板默认分区 + AI 长期记忆管理。
 * 返回时恢复进入前的页面；各主页面 v-show 保留日期/视图，计时组件不受影响。
 */
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'

import { memoryClearConfirmText } from '../lib/ai'
import { useAiStore } from '../stores/ai'
import { useBackgroundStore } from '../stores/background'
import { usePageStore } from '../stores/page'
import { useGuideStore } from '../stores/guide'

const page = usePageStore()
const guide = useGuideStore()
const background = useBackgroundStore()
const ai = useAiStore()
const { presets, defaultPresetId, presetsLoading } = storeToRefs(background)
const { memories, memoryBusy, error: aiError } = storeToRefs(ai)

const category = ref<'board' | 'ai' | 'general'>('board')

/* ----------------------------- 白板：默认分区 ----------------------------- */
const selectedPreset = ref('')
const presetSaving = ref(false)
const presetNotice = ref<string | null>(null)
const presetError = ref<string | null>(null)

const previewPreset = computed(
  () => presets.value.find((preset) => preset.id === selectedPreset.value) ?? null,
)

async function loadPresetSettings(): Promise<void> {
  await background.loadPresets()
  selectedPreset.value = defaultPresetId.value ?? ''
}

async function saveDefaultPreset(): Promise<void> {
  if (presetSaving.value) return
  presetSaving.value = true
  presetNotice.value = null
  presetError.value = null
  const ok = await background.setDefaultPreset(
    selectedPreset.value === '' ? null : selectedPreset.value,
  )
  if (ok) {
    presetNotice.value = '已保存：用于新建白板；已存在的白板不会被重排。'
  } else {
    // 保存失败保留用户的选择，可再次点保存重试。
    presetError.value = background.presetError ?? '保存默认分区失败，请重试'
  }
  presetSaving.value = false
}

/* ----------------------------- AI：长期记忆 ----------------------------- */
const memoryText = ref('')
const memoryTopic = ref('')
const memoryLocalError = ref<string | null>(null)
const memoryNotice = ref<string | null>(null)
const editId = ref<string | null>(null)
const editText = ref('')
const clearConfirmOpen = ref(false)
const clearError = ref<string | null>(null)
const clearText = computed(() => memoryClearConfirmText(memories.value.length))

async function loadMemories(): Promise<void> {
  if (!ai.loaded) await ai.load()
  else await ai.refreshState()
}

async function addMemory(): Promise<void> {
  memoryLocalError.value = null
  memoryNotice.value = null
  if (memoryText.value.trim() === '') {
    memoryLocalError.value = '记忆内容不能为空'
    return
  }
  if (await ai.addMemory(memoryText.value, memoryTopic.value)) {
    memoryText.value = ''
    memoryTopic.value = ''
    memoryNotice.value = '已添加长期记忆'
  } else {
    memoryLocalError.value = aiError.value ?? '添加失败，请重试'
  }
}

function beginEdit(memoryId: string, text: string): void {
  editId.value = memoryId
  editText.value = text
  memoryLocalError.value = null
}

async function saveEdit(): Promise<void> {
  const id = editId.value
  if (id === null) return
  if (await ai.updateMemory(id, editText.value)) {
    editId.value = null
    editText.value = ''
    memoryNotice.value = '记忆已更新'
  } else {
    // 失败保留输入，允许重试。
    memoryLocalError.value = aiError.value ?? '更新失败，请重试'
  }
}

async function removeMemory(id: string): Promise<void> {
  memoryLocalError.value = null
  await ai.removeMemory(id)
  if (aiError.value !== null) memoryLocalError.value = aiError.value
}

async function confirmClear(): Promise<void> {
  clearError.value = null
  await ai.clearMemories()
  if (aiError.value !== null) {
    clearError.value = aiError.value
    return
  }
  clearConfirmOpen.value = false
  memoryNotice.value = '长期记忆已清空'
}

onMounted(() => {
  void loadPresetSettings()
  void loadMemories()
})
</script>

<template>
  <main class="settings-page" data-settings-page>
    <section class="settings" aria-label="设置">
      <header class="settings__header">
        <button class="settings__back" data-settings-back type="button" @click="page.closeSettings()">
          返回
        </button>
        <p class="settings__brand mast-title">设置<span aria-hidden="true">SETTINGS</span></p>
        <p class="settings__hint">返回后恢复原页面与日期</p>
      </header>

      <div class="settings__layout">
        <nav class="settings__nav" aria-label="设置分类">
          <button class="settings__nav-item" :class="{ 'is-active':category === 'general' }"
            type="button" data-settings-category="general" @click="category = 'general'">常规</button>
          <button
            class="settings__nav-item"
            :class="{ 'is-active': category === 'board' }"
            data-settings-category="board"
            type="button"
            @click="category = 'board'"
          >
            白板
          </button>
          <button
            class="settings__nav-item"
            :class="{ 'is-active': category === 'ai' }"
            data-settings-category="ai"
            type="button"
            @click="category = 'ai'"
          >
            AI 助手
          </button>
        </nav>

        <section class="settings__panel">
          <div v-if="category === 'board'" data-settings-board>
            <h2 class="settings__title">白板</h2>
            <label class="appearance-option">
              <input v-model="page.plainBoard" type="checkbox" data-plain-board />
              隐藏山景底纹
            </label>
            <div class="settings__field">
              <label class="settings__label" for="settings-default-preset">新白板的默认分区</label>
              <select
                id="settings-default-preset"
                v-model="selectedPreset"
                class="settings__input"
                data-default-preset
                :disabled="presetsLoading"
              >
                <option value="">无分区</option>
                <option v-for="preset in presets" :key="preset.id" :value="preset.id">
                  {{ preset.name }}
                </option>
              </select>
              <p class="settings__hint" data-default-preset-hint>
                用于新建白板，不会重排已经建立的板。
              </p>
            </div>

            <div class="settings__preview" data-default-preset-preview>
              <p v-if="previewPreset === null" class="settings__preview-empty">
                无分区预览
              </p>
              <template v-else>
                <span
                  v-for="(zone, index) in previewPreset.zones"
                  :key="`preview-${index}`"
                  class="settings__preview-zone"
                  :style="{
                    left: `${zone.x * 100}%`,
                    top: `${zone.y * 100}%`,
                    width: `${zone.w * 100}%`,
                    height: `${zone.h * 100}%`,
                    background: zone.color,
                  }"
                ></span>
              </template>
            </div>

            <p v-if="presetNotice !== null" class="settings__notice" data-default-preset-notice>
              {{ presetNotice }}
            </p>
            <p v-if="presetError !== null" class="settings__error" data-default-preset-error>
              {{ presetError }}
            </p>
            <button
              class="settings__button settings__button--primary"
              data-default-save
              type="button"
              :disabled="presetSaving || presetsLoading"
              @click="saveDefaultPreset"
            >
              {{ presetSaving ? '保存中…' : '保存默认分区' }}
            </button>
          </div>

          <div v-else-if="category === 'general'" data-settings-general>
            <h2 class="settings__title">常规</h2>
            <label class="appearance-option">
              <input type="checkbox" data-close-to-tray :checked="background.closeToTray"
                :disabled="presetsLoading || background.traySaving"
                @change="background.setCloseToTray(($event.target as HTMLInputElement).checked)" />
              关闭窗口时最小化到系统托盘
            </label>
            <p class="settings__hint">开启后，点击右上角的 × 会隐藏窗口，番茄钟继续运行。单击托盘图标恢复窗口，右键选择「退出日程记录」可彻底退出。</p>
            <p v-if="background.trayError" class="settings__error" role="alert">{{ background.trayError }}</p>
            <h2 class="settings__title" style="margin-top:28px">使用帮助</h2>
            <p class="settings__hint">按 F1 查看当前功能的图文说明。练习用的便签不会保存到白板。</p>
            <button class="settings__button" type="button" data-replay-tour @click="guide.tour()">重温新手引导</button>
            <button class="settings__button" type="button" @click="guide.manual('board')">使用手册</button>
            <button class="settings__button" type="button" @click="guide.manual('changes')">最近更新</button>
          </div>
          <div v-else data-settings-ai>
            <h2 class="settings__title">AI 助手 · 长期记忆</h2>
            <p class="settings__hint">
              长期记忆会跨会话保留；也可以在与 AI 对话时确认候选记忆。
            </p>
            <div class="settings__memory-form">
              <textarea
                v-model="memoryText"
                class="settings__input settings__textarea"
                data-memory-text
                rows="2"
                maxlength="500"
                placeholder="要长期记住的内容"
              ></textarea>
              <input
                v-model="memoryTopic"
                class="settings__input"
                data-memory-topic
                type="text"
                maxlength="50"
                placeholder="主题（可空）"
              />
              <button
                class="settings__button settings__button--primary"
                data-memory-add
                type="button"
                :disabled="memoryBusy"
                @click="addMemory"
              >
                添加记忆
              </button>
            </div>
            <p v-if="memoryLocalError !== null" class="settings__error" data-memory-error>
              {{ memoryLocalError }}
            </p>
            <p v-if="memoryNotice !== null" class="settings__notice" data-memory-notice>
              {{ memoryNotice }}
            </p>

            <p v-if="memories.length === 0" class="settings__empty" data-memory-empty>
              还没有长期记忆。可手动添加，或在 AI 对话里确认候选记忆。
            </p>
            <ul v-else class="settings__memories" data-memory-list>
              <li v-for="memory in memories" :key="memory.id" class="settings__memory" data-memory-row>
                <template v-if="editId === memory.id">
                  <input
                    v-model="editText"
                    class="settings__input"
                    data-memory-edit-input
                    type="text"
                    maxlength="500"
                  />
                  <div class="settings__row">
                    <button class="settings__button" data-memory-edit-save type="button" :disabled="memoryBusy" @click="saveEdit">
                      保存
                    </button>
                    <button class="settings__button" data-memory-edit-cancel type="button" @click="editId = null">
                      取消
                    </button>
                  </div>
                </template>
                <template v-else>
                  <p class="settings__memory-text" data-memory-content>{{ memory.text }}</p>
                  <p class="settings__memory-topic" data-memory-topic-label>
                    {{ memory.topic === '' ? '无主题' : memory.topic }}
                  </p>
                  <div class="settings__row">
                    <button class="settings__button" data-memory-edit type="button" @click="beginEdit(memory.id, memory.text)">
                      编辑
                    </button>
                    <button
                      class="settings__button settings__button--danger"
                      data-memory-remove
                      type="button"
                      :disabled="memoryBusy"
                      @click="removeMemory(memory.id)"
                    >
                      删除
                    </button>
                  </div>
                </template>
              </li>
            </ul>

            <p v-if="clearConfirmOpen" class="settings__warn" data-memory-clear-confirm>
              {{ clearText }}
              <button
                class="settings__button settings__button--danger"
                data-memory-clear-yes
                type="button"
                :disabled="memoryBusy"
                @click="confirmClear"
              >
                确认清空
              </button>
              <button class="settings__button" data-memory-clear-cancel type="button" @click="clearConfirmOpen = false">
                取消
              </button>
            </p>
            <p v-if="clearError !== null" class="settings__error" data-memory-clear-error>
              {{ clearError }}
            </p>
            <button
              class="settings__button settings__button--danger"
              data-memory-clear
              type="button"
              :disabled="memoryBusy || memories.length === 0"
              @click="clearConfirmOpen = true"
            >
              清空全部记忆
            </button>
          </div>
        </section>
      </div>
    </section>
  </main>
</template>

<style scoped>
.settings-page {
  height: 100%;
  padding: var(--board-inset);
  background: var(--color-board-bg);
}

.settings {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 10px;
}

.settings__header {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.settings__back,
.settings__button {
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
  cursor: pointer;
}

.settings__button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf6;
}

.settings__button--danger {
  color: var(--color-error);
}

.settings__button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.settings__brand {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-title);
  font-weight: var(--font-weight-semibold);
}

.settings__hint {
  margin: 0;
  color: var(--color-muted);
  font-size: 11px;
  line-height: 1.5;
}

.settings__layout {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-columns: 170px 1fr;
  gap: 10px;
}

.settings__nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--color-line-soft);
  border-radius: 9px;
  background: rgba(250, 249, 244, 0.7);
}

.settings__nav-item {
  min-height: 32px;
  padding: 5px 9px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
  text-align: left;
  cursor: pointer;
}

.settings__nav-item.is-active {
  background: var(--color-accent);
  color: #fffdf6;
}

.settings__panel {
  min-width: 0;
  overflow: auto;
  padding: 12px 14px;
  border: 1px solid var(--color-line-soft);
  border-radius: 9px;
  background: rgba(250, 249, 244, 0.7);
}

.settings__title {
  margin: 0 0 10px;
  color: var(--color-ink);
  font-size: var(--text-body);
}

.settings__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 360px;
}

.settings__label {
  color: var(--color-muted);
  font-size: var(--text-aux);
}

.settings__input {
  min-height: 30px;
  padding: 5px 8px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: var(--color-paper-white);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--text-aux);
}

.settings__textarea {
  min-height: 58px;
  resize: vertical;
}

.settings__preview {
  position: relative;
  max-width: 260px;
  aspect-ratio: 16 / 10;
  margin: 8px 0;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: 7px;
  background: var(--color-board-bg);
}

.settings__preview-zone {
  position: absolute;
  border: 1px solid rgba(52, 74, 68, 0.18);
  border-radius: 4px;
  opacity: 0.7;
}

.settings__preview-empty {
  margin: 0;
  padding-top: 40%;
  color: var(--color-muted);
  font-size: 11px;
  text-align: center;
}

.settings__notice {
  margin: 6px 0;
  color: var(--color-accent);
  font-size: 11px;
}

.settings__error {
  margin: 6px 0;
  color: var(--color-error);
  font-size: 11px;
}

.settings__warn {
  margin: 8px 0;
  padding: 6px;
  border: 1px solid var(--color-line);
  border-radius: 6px;
  background: rgba(243, 227, 195, 0.6);
  color: var(--color-ink);
  font-size: 11px;
  line-height: 1.6;
}

.settings__memory-form {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-width: 520px;
  margin-bottom: 10px;
}

.settings__memories {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.settings__memory {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border: 1px solid var(--color-line-soft);
  border-radius: 6px;
  background: var(--color-paper-white);
}

.settings__memory-text {
  margin: 0;
  color: var(--color-ink);
  font-size: var(--text-aux);
  line-height: 1.5;
}

.settings__memory-topic {
  margin: 0;
  color: var(--color-muted);
  font-size: 10px;
}

.settings__row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.settings__empty {
  margin: 10px 0;
  color: var(--color-muted);
  font-size: 11px;
}

@media (max-width: 1100px) {
  .settings__layout {
    grid-template-columns: 1fr;
  }

  .settings__nav {
    flex-direction: row;
  }

  .settings__nav-item {
    flex: 1;
    text-align: center;
  }
}
</style>
