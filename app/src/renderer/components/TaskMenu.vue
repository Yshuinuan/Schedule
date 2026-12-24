<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ItemDto, BoardItemDto, BookSummaryDto } from '../../shared/api'
import { formatPriority } from '../lib/taskNote'
import { statusLabel } from '../lib/taskStatus'

const props = defineProps<{
  item: ItemDto | BookSummaryDto
  anchor: HTMLElement
  point?: { x: number; y: number }
  resources: number
  entries: number
}>()
const emit = defineEmits<{ pick: [section: string]; close: [] }>()
const menu = ref<HTMLElement>()
const task = computed(() => 'kind' in props.item ? props.item : null)
const heading = computed(() => !task.value ? '便签本操作' : task.value.kind === 'plain' ? '便签操作' : '任务操作')
const status = computed(() => (task.value as BoardItemDto | null)?.statusOnDay ?? task.value?.status ?? 'pending')
const edit = ['修改内容', '', 'M14 5l5 5M4 20l5-1L21 7l-5-5L4 14zM12 21h9'] as const
const resourceOption = computed(() => ['关联资源', props.resources ? String(props.resources) : '', 'M10 14l4-4M8 11l-2 2a4 4 0 0 0 6 6l3-3M16 13l2-2a4 4 0 0 0-6-6L9 8'] as const)
const options = computed(() => !task.value ? [edit] : task.value.kind === 'plain' ? [edit, resourceOption.value] : [
  edit,
  ...(task.value.kind === 'repeat' ? [['修改重复日期', '', 'M4 12a8 8 0 0 1 14-5l2 3m0-6v6h-6M20 14a8 8 0 0 1-14 4l-2-3m0 6v-6h6'] as const] : []),
  ['优先级', formatPriority(props.item.priority), 'M4 19v-4h3v4zM11 19v-9h3v9zM18 19V5h3v14z'],
  ['期限', [props.item.dueDay?.slice(5).replace('-', '/'), task.value.dueTime].filter(Boolean).join(' '), 'M3 5h18v16H3zM3 10h18M7 2v6M17 2v6M7 15h7'],
  resourceOption.value,
  ['安排到日历', '', 'M12 3a9 9 0 1 1-.01 0M12 7v6l4 2'],
  ['状态', status.value === 'pending' ? '未完成' : statusLabel(status.value), 'M12 3a9 9 0 1 1-.01 0M7 12l4 4 6-8'],
  ['记录投入', '', 'M4 20h4L21 7l-4-4L4 16zM14 6l4 4'],
  ['复盘', props.entries ? props.entries + ' 条' : '', 'M5 6H2V2M2 6a10 10 0 1 1 0 12M12 7v5l-4 2'],
] as const)

function place() {
  const el = menu.value
  if (!el) return
  const rect = props.anchor.getBoundingClientRect()
  const left = props.point?.x ?? rect.right - el.offsetWidth
  const below = (props.point?.y ?? rect.bottom) + 4
  const above = (props.point?.y ?? rect.top) - el.offsetHeight - 4
  const top = below + el.offsetHeight <= innerHeight - 10 ? below : above
  el.style.left = Math.max(10, Math.min(left, innerWidth - el.offsetWidth - 10)) + 'px'
  el.style.top = Math.max(10, Math.min(top, innerHeight - el.offsetHeight - 10)) + 'px'
}
function outside(event: Event) {
  const target = event.target
  if (!(target instanceof Node) || menu.value?.contains(target) || props.anchor.contains(target)) return
  emit('close')
}
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    props.anchor.focus({ preventScroll: true })
    emit('close')
  }
  const buttons = Array.from(menu.value?.querySelectorAll('button') ?? [])
  const index = buttons.findIndex(b => b === document.activeElement)
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
}
onMounted(() => {
  place()
  props.anchor.setAttribute('aria-expanded', 'true')
  menu.value?.querySelector('button')?.focus({ preventScroll: true })
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('resize', place)
  window.addEventListener('focusin', outside)
})
onBeforeUnmount(() => {
  props.anchor.removeAttribute('aria-expanded')
  window.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('resize', place)
  window.removeEventListener('focusin', outside)
})
</script>

<template>
  <div ref="menu" class="task-menu" role="menu" :aria-label="heading" data-task-menu
    @keydown="keyboard" @contextmenu.prevent @click.stop>
    <div class="task-menu__head"><b>{{ heading }}</b><span>{{ !task ? 'BOOK' : task.kind === 'plain' ? 'NOTE' : 'TASK' }}</span></div>
    <button v-for="[name, value, icon] in options" :key="name" role="menuitem"
      type="button" :data-task-option="name" @click="emit('pick',name)">
      <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><path :d="icon"/></svg>
      {{ name }}<small>{{ value }}</small>
      <svg width="11" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
    </button>
  </div>
</template>

<style scoped>
.task-menu {
  position: fixed; z-index: 75; width: 208px; max-height: calc(100vh - 20px); overflow: auto;
  background: #fafbf9; padding: 0 5px 5px; border: 1px solid #21282b30; border-top: 3px solid #222629;
  box-shadow: 0 12px 32px #18202429, 0 2px 5px #18202418; border-radius: 2px;
}
.task-menu__head { display:flex; align-items:center; gap:8px; height:35px; margin:0 8px 4px; font-size:12px; border-bottom:1px solid #25344326; }
.task-menu__head::before { content:''; width:5px; height:13px; background:var(--signal); transform:skew(-14deg); }
.task-menu__head span { margin-left:auto; font:11px var(--font-mono); letter-spacing:1px; color:#667176; }
button { display:grid; grid-template-columns:18px 1fr auto 11px; align-items:center; gap:9px; width:100%; height:34px; font-size:13px; font-weight:550; cursor:pointer; padding:0 9px; text-align:left; border:0; background:transparent; }
button small { font-size:11px; font-weight:400; color:#556166; }
button[data-task-option="状态"] { margin-top:4px; border-top:1px solid #25344326; }
button:is(:hover,:focus-visible) { background:#222629; color:white; outline:none; }
button:is(:hover,:focus-visible) small { color:#eee; }
button:is(:hover,:focus-visible) svg:last-child { color:var(--signal); }
</style>
