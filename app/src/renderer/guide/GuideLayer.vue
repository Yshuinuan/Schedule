<script setup lang="ts">
import { defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useGuideStore } from '../stores/guide'
import Tour from './GuideTour.vue'

const Manual = defineAsyncComponent(() => import('./GuideManual.vue'))
const guide = useGuideStore()
const layer = ref<HTMLDialogElement>()
const zoom = ref('')
watch(zoom, async value => {
  await nextTick()
  layer.value?.querySelector<HTMLElement>(value ? '.zoom' : '[data-help-image]')?.focus({preventScroll:true})
})
function back() {
  if (zoom.value) zoom.value = ''
  else guide.close()
}
function key(event: KeyboardEvent) {
  // 不把引导里的键盘操作传给底下的日程、课程草稿或任务浮窗。
  if (event.key === 'Escape' && !event.isComposing) {
    event.preventDefault()
    back()
  }
}
onMounted(() => {
  if (layer.value?.showModal) layer.value.showModal()
  else layer.value?.setAttribute('open', '')
})
onBeforeUnmount(() => layer.value?.close?.())
</script>

<template>
  <Teleport to="body">
    <dialog ref="layer" class="guide-layer" :aria-label="guide.mode === 'tour' ? '新手引导' : '使用手册'"
      @keydown.stop="key" @cancel.prevent="back" @contextmenu.prevent>
      <Tour v-if="guide.mode === 'tour'" />
      <div v-else class="guide-shade" @click.self="back">
        <Manual :inert="!!zoom" @zoom="zoom = $event" />
        <button v-if="zoom" class="zoom" autofocus aria-label="关闭放大图" @click="back">
          <img :src="zoom" alt="操作示例放大图" /><span>点击图片或按 Esc 返回</span>
        </button>
      </div>
    </dialog>
  </Teleport>
</template>

<style>
.guide-layer { position:fixed; inset:0; padding:0; margin:0; width:100%; height:100%; max-width:none; max-height:none;
  border:0; color:#1c2428; background:transparent; font:14px/1.6 var(--font-sans);
  overflow:hidden; -webkit-app-region:no-drag; }
.guide-layer::backdrop { background:transparent; }
.guide-layer button { color:inherit; cursor:pointer; background:none; border:none; font:inherit; padding:0; }
.guide-layer button:focus-visible { outline:2px solid #148773; outline-offset:-2px; }
.guide-layer .action { font-weight:650; line-height:1.2; padding:12px 18px; background:var(--signal); color:#171b1d;
  clip-path:polygon(0 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%); }
.guide-layer .action:hover { background:#ffed73; }
.guide-layer .code { font:600 11px var(--font-mono); letter-spacing:1.3px; }
.guide-layer :is(h1,h2,h3,p) { margin:0; }
.guide-shade,.guide-layer .zoom { position:absolute; inset:0; display:grid; place-items:center; background:#121a21a1; }
.guide-layer .zoom { z-index:2; background:#101619f5; cursor:zoom-out; }
.guide-layer .zoom img { width:96vw; height:90vh; object-fit:contain; }
.guide-layer .zoom span { position:absolute; bottom:1vh; color:white; }
</style>
