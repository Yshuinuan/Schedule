<script setup lang="ts">
import { computed, onMounted, ref, reactive } from 'vue'
import { validateRepeatForm, weekdayOf, WEEKDAY_OPTIONS } from '../lib/repeatNote'
import { formatRepeatRule } from '../../shared/repeat'
import type { BookSummaryDto, ItemDto, UpdateContentInput, SeriesDto, UpdateTaskRuleInput } from '../../shared/api'

const props = defineProps<{
  item: ItemDto | BookSummaryDto
  series?: SeriesDto
  saveDates: (input: UpdateTaskRuleInput) => Promise<string | null>
  save: (input: UpdateContentInput) => Promise<string | null>
}>()
const emit = defineEmits<{ close: [] }>()
const kind = 'kind' in props.item ? props.item.kind : 'book'
const name = { plain:'普通便签', task:'任务', child:'子任务', book:'便签本', repeat:'本次任务' }[kind]
const rule = props.series?.rule
const form = reactive({
  title:props.item.title, bodyMd:'', estimateMin:'', priority:0,
  startDay:rule?.startDay ?? '', untilDay:rule?.untilDay ?? '',
  frequency:rule?.frequency ?? 'daily', intervalN:rule?.intervalN ?? 1,
  weekdays:rule?.weekdays.length ? [...rule.weekdays] : [weekdayOf(rule?.startDay ?? '')],
})
const checked = computed(() => validateRepeatForm(form))
const heading = props.series ? '修改重复日期' : '修改内容'
const title = ref(props.item.title)
const body = ref(props.item.bodyMd)
const first = ref<HTMLInputElement>()
const text = ref<HTMLTextAreaElement>()
const error = ref<string | null>(null)
const saving = ref(false)
const valid = computed(() => props.series ? checked.value.canCreate : !!(kind === 'plain' ? body.value.trim() : title.value.trim()) &&
  (body.value !== props.item.bodyMd || title.value.trim() !== props.item.title))
onMounted(() => (first.value ?? text.value)?.focus())
function close() { if (!saving.value) emit('close') }
async function submit() {
  if (!valid.value || saving.value) return
  saving.value = true
  try {
    if (props.series && checked.value.input) {
      error.value = await props.saveDates({ seriesId:props.series.id, expectedVersion:props.series.version, rule:checked.value.input.rule })
      return
    }
    error.value = await props.save({ itemId:props.item.id, expectedVersion:props.item.version,
      title:title.value.trim(), bodyMd:body.value })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="shade" @click.self="close" @keydown.esc.stop.prevent="close">
    <form role="dialog" aria-modal="true" :aria-label="heading" data-note-edit
      @submit.prevent="submit" @keydown.ctrl.enter.prevent="submit">
      <header>{{ heading }} <span>{{ series ? item.title : name }}</span></header>
      <template v-if="series">
        <div class="pair">
          <label>开始日期<input v-model="form.startDay" type="date" required data-rule-start /></label>
          <label>结束日期（含当天，留空不限）<input v-model="form.untilDay" type="date" :min="form.startDay" data-rule-end /></label>
        </div>
        <div class="pair">
          <label>重复方式<select v-model="form.frequency" data-rule-frequency>
            <option value="daily">按天</option><option value="weekly">按周</option>
          </select></label>
          <label>间隔（{{ form.frequency === 'daily' ? '天' : '周' }}）<input v-model.number="form.intervalN" type="number" min="1" max="30" required /></label>
        </div>
        <div v-if="form.frequency === 'weekly'" class="weekdays">
          <label v-for="day in WEEKDAY_OPTIONS" :key="day.value">
            <input v-model="form.weekdays" type="checkbox" :value="day.value" />周{{ day.label }}
          </label>
        </div>
        <p v-if="!checked.canCreate">{{ checked.startDayError || checked.untilDayError || checked.intervalError || checked.weekdaysError }}</p>
        <div v-else class="preview">{{ formatRepeatRule(checked.rule) }} · 从 {{ form.startDay }} 起{{ form.untilDay ? '至 ' + form.untilDay : '' }}<br />
          保存后整组便签按新日期增减，已记录的投入会保留。
        </div>
      </template>
      <template v-else>
        <label v-if="kind !== 'plain'">名称
          <input ref="first" v-model="title" maxlength="200" :disabled="saving" data-edit-title />
        </label>
        <label>{{ kind === 'book' ? '说明' : '正文' }}
          <textarea ref="text" v-model="body" maxlength="200000" :disabled="saving" data-edit-body></textarea>
        </label>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <span>{{ !series && kind === 'repeat' ? '仅修改本次内容' : 'Ctrl + Enter 保存' }}</span>
        <button type="button" :disabled="saving" @click="close">取消</button>
        <button type="submit" :disabled="!valid || saving">{{ saving ? '保存中…' : '保存' }}</button>
      </footer>
    </form>
  </div>
</template>

<style scoped>
.shade { position:fixed; inset:0; z-index:90; display:grid; place-items:center; background:#15202738; backdrop-filter:blur(3px); }
form { width:min(490px,94vw); max-height:92vh; overflow:auto; padding:19px 22px; display:grid; gap:16px; background:#fafbf9; color:#22272a; border-radius:3px; border-top:3px solid; box-shadow:0 14px 42px #19253730; }
header, footer { display:flex; align-items:center; gap:10px; }
header { font-size:17px; font-weight:700; }
header::before { content:''; width:5px; height:17px; background:var(--signal); transform:skew(-14deg); }
label, span { font-size:12px; font-weight:500; color:#54646b; }
header span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
header { white-space:nowrap; min-width:0; }
form { grid-template-columns:minmax(0,1fr); }
.pair { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.weekdays { display:flex; flex-wrap:wrap; gap:8px; }
.weekdays label { display:flex; gap:4px; align-items:center; cursor:pointer; }
.weekdays input { margin:0; width:auto; accent-color:#263335; }
.preview { font-size:13px; background:#edf1f2; padding:10px; line-height:1.8; border-left:3px solid var(--signal); }
input, textarea, select { width:100%; display:block; padding:10px; font-family:inherit; line-height:1.6; font-size:14px; color:#202629; margin-top:5px; border:1px solid #cbd2d3; background:white; border-radius:2px; }
textarea { resize:vertical; height:min(210px,35vh); min-height:90px; }
input:focus, textarea:focus { outline:1px solid #24292b; }
footer span { margin-right:auto; }
button { background:white; font-weight:600; border:1px solid #ced5d6; padding:8px 22px; cursor:pointer; }
button[type=submit] { background:#22272a; border-color:transparent; color:white; }
button:enabled:hover { background:var(--signal); color:#15191b; }
button:disabled { opacity:.45; cursor:default; }
p { color:#b5331b; margin:0; }
</style>
