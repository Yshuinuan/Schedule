<script setup lang="ts">
import { useGuideStore } from '../stores/guide'
import { computed, ref } from 'vue'
import { addDays, isValidDay } from '../../shared/date'
import { readPeriods } from '../lib/coursePeriods'
import { courseImportSchema, expandCourse, previewSchema, resolveCourse, type CourseDraft, type Period } from '../../shared/courses'
import { useCalendarStore } from '../stores/calendar'
import { useBoardStore } from '../stores/board'

const calendar = useCalendarStore()
const board = useBoardStore()
const emit = defineEmits<{ close: [] }>()
const current = calendar.range?.events.find(e => e.course)
const monday = ref(current?.course ? addDays(current.eventDay,
  1 - (new Date(current.eventDay + 'T00:00Z').getUTCDay() || 7) - 7 * (current.course.week - 1)) : '')
const periods = ref<Period[]>(readPeriods())
try {
  monday.value ||= localStorage.getItem('course.monday') ?? ''
} catch { /* 使用默认作息 */ }
const rows = ref<CourseDraft[]>([])
const weekdays = ['星期','周一','周二','周三','周四','周五','周六','周日']
const instruction = ref('')
const image = ref('')
const busy = ref('')
const error = ref('')
const notice = ref('')
const tab = ref<'draft'|'periods'|'dates'>('draft')
const target = ref(-1)
const previous = ref<CourseDraft[] | null>(null)
function restore() {
  if (previous.value) rows.value = previous.value
  previous.value = null
  target.value = -1
  notice.value = '已撤销本次 AI 修改'
}
const isMonday = computed(() => isValidDay(monday.value) && new Date(monday.value+'T00:00:00Z').getUTCDay() === 1)
const resolved = computed(() => rows.value.map(r => resolveCourse(r, periods.value)))
const plans = computed(() => resolved.value.map(r => expandCourse(monday.value, r)))
const dates = computed(() => plans.value.flat().sort((a,b) => a.startLocal.localeCompare(b.startLocal)))
const invalid = computed(() => plans.value.findIndex(p => p.length === 0))
const overlaps = computed(() => dates.value.filter((s,i,list) => i > 0 && list[i-1].endLocal > s.startLocal).length)
const ready = computed(() => isMonday.value && rows.value.length > 0 && invalid.value < 0 &&
  courseImportSchema.safeParse({ monday: monday.value, rows: resolved.value }).success && dates.value.length <= 1500)
function add() {
  previous.value = null
  rows.value.push({ title:'', weeks:'', weekday:1, first:1, last:2, start:'', end:'', teacher:'', location:'' })
  tab.value = 'draft'
}
function remove(i: number) {
  previous.value = null
  rows.value.splice(i,1)
  target.value = -1
}
async function pick(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  busy.value = '正在读取'
  error.value = ''
  image.value = ''
  try {
    if (file.name.toLowerCase().endsWith('.json')) {
      if (file.size > 250000) throw Error()
      const data = previewSchema.parse(JSON.parse(await file.text()))
      if (data.monday && !rows.value.length) monday.value = data.monday
      previous.value = null
      rows.value.push(...data.courses)
      tab.value = 'draft'
      notice.value = '已在本机读取草稿，请核对后导入'
      return
    }
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 12*1024*1024) throw Error()
    image.value = await new Promise<string>((resolve,reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
    notice.value = '图片仅在本地预览，点「AI 识别」后才会发送'
  } catch { error.value = '请选择 12 MB 以内的 PNG、JPEG、WebP 或有效的课表草稿 JSON' }
  finally { busy.value = '' }
}
async function recognize() {
  busy.value = '正在识别'
  error.value = notice.value = ''
  const i = target.value
  try {
    const text = i < 0 ? instruction.value.trim() :
      '根据要求改写下面这条课程。保留未提及的内容，若部分周次变更就拆成多行并保留原有其他周。改节次时清空旧钟点。原课程 JSON：' +
      JSON.stringify(rows.value[i]) + '。修改要求：' + instruction.value.trim()
    const data = await calendar.recognizeCourses({ image: image.value || undefined, instruction: text || undefined })
    if (isValidDay(data.monday) && !rows.value.length) monday.value = data.monday
    if (i < 0) { previous.value = null; rows.value.push(...data.courses) }
    else {
      previous.value = rows.value.map(row => ({ ...row }))
      rows.value.splice(i, 1, ...data.courses)
    }
    notice.value = '已生成 ' + data.courses.length + ' 行，请对照原图核实周次、节次和教师'
    instruction.value = image.value = ''
    target.value = -1
    tab.value = 'draft'
  } catch (e) { error.value = e instanceof Error ? e.message : '识别失败，请重试' }
  finally { busy.value = '' }
}
async function save() {
  if (busy.value || !ready.value) return
  busy.value = '正在导入'
  error.value = ''
  try {
    const result = await calendar.importCourses({ monday:monday.value, rows:resolved.value })
    try {
      localStorage.setItem('course.monday', monday.value)
      localStorage.setItem('course.periods', JSON.stringify(periods.value))
    } catch { /* 不影响已写入的课次 */ }
    previous.value = null
    rows.value = []
    target.value = -1
    tab.value = 'draft'
    notice.value = `已导入 ${result.inserted} 次课，跳过同名同时段课程 ${result.skipped} 次`
    if (board.currentDay) await calendar.loadBoardDay(board.currentDay)
  } catch (e) { error.value = e instanceof Error ? e.message : '写入失败' }
  finally { busy.value = '' }
}
</script>

<template>
  <Teleport to="body">
    <div class="course-shade" @keydown.esc.stop="!busy && !rows.length && emit('close')" @click.self="!busy && !rows.length && emit('close')">
      <section role="dialog" aria-modal="true" aria-label="课程表" class="course-box">
        <header><strong>课程表</strong><small>COURSES</small>
          <button type="button" @click="useGuideStore().manual('courses')">课表帮助</button>
          <button class="push" :disabled="!!busy" @click="emit('close')">{{ rows.length ? '放弃草稿并关闭' : '关闭' }} ×</button></header>
        <fieldset :disabled="!!busy">
          <div class="tools">
            <label>第一周周一 <input v-model="monday" type="date" data-first-monday /></label>
            <button :class="{ active:tab==='periods' }" @click="tab=tab==='periods'?'draft':'periods'">节次作息</button>
            <button class="push" @click="add">＋ 手动添加</button>
            <button @click="($refs.file as HTMLInputElement).click()">选择图片 / 草稿</button>
            <input ref="file" type="file" hidden accept="image/jpeg,image/png,image/webp,.json" @change="pick" />
          </div>
          <div class="tools">
            <select v-model="target" aria-label="文字操作">
              <option :value="-1">新增课程</option>
              <option v-for="(r,i) in rows" :key="i" :value="i">改第 {{ i+1 }} 行 · {{ r.title }}</option>
            </select>
            <input v-model="instruction" class="grow" maxlength="2000" :placeholder="target<0?'例：第 1–8 周周二 3–4 节，线性代数，A201，李老师':'例：第 5 周改到周四第 1–2 节，其余不变'" />
            <button class="dark" :disabled="(!instruction.trim() && !image) || (target>=0 && !instruction.trim())" @click="recognize">{{ busy || 'AI 识别' }}</button>
          </div>
          <p>只在点击 AI 识别时向 DeepSeek 发送所选图片、输入文字和选中行，按 API 用量计费。手动录入和草稿读取均在本机完成。</p>
          <div v-if="image" class="preview"><img :src="image" alt="本地预览" /><button @click="image=''">移除图片</button></div>
          <div v-if="error || notice" :class="{ warning:error }" role="status">{{ error || notice }} <button v-if="previous" @click="restore">撤销 AI 修改</button></div>
          <div v-if="tab==='periods'" class="periods">
            <label v-for="(p,i) in periods" :key="i">{{ i+1 }} 节 <input v-model="p.start" type="time"/> – <input v-model="p.end" type="time"/></label>
          </div>
          <div v-else-if="!rows.length" class="empty">
            <strong>从一张课表开始</strong>
            <p>选择含星期、节次和周次的完整截图，或在上方直接描述课程。</p>
            <p>识别后可逐行修正，再预览每一次课的实际日期。</p>
          </div>
          <div v-else-if="tab==='draft'" class="grid">
            <div class="line headings"><span>#</span><span>课程名称</span><span>星期</span><span>教学周</span><span>起止节次</span><span>时间 / 自定</span><span>地点</span><span>教师</span></div>
            <div v-for="(r,i) in rows" :key="i" class="line" :class="{ bad:isMonday&&!plans[i]?.length, chosen:target===i }">
              <span>{{ i+1 }}</span>
              <input v-model="r.title" maxlength="200" placeholder="课程名" />
              <select v-model="r.weekday"><option v-for="(d,j) in weekdays" :key="d" :value="j">{{ d }}</option></select>
              <input v-model="r.weeks" maxlength="200" placeholder="1-8,10" />
              <div class="pair"><input v-model.number="r.first" type="number" min="1" max="13" @input="r.start=r.end=''" />–<input v-model.number="r.last" type="number" min="1" max="13" @input="r.start=r.end=''" /></div>
              <div class="pair"><input v-model="r.start" :placeholder="resolved[i].start || '开始'" maxlength="5" />–<input v-model="r.end" :placeholder="resolved[i].end || '结束'" maxlength="5"/></div>
              <input v-model="r.location" maxlength="200" placeholder="待核对" />
              <input v-model="r.teacher" maxlength="200" placeholder="待核对" />
              <button :aria-label="'移除第'+(i+1)+'行'" @click="remove(i)">×</button>
            </div>
          </div>
          <div v-else class="grid dates">
            <div v-for="(d,i) in dates" :key="i"><span>第 {{ d.course.week }} 周</span><b>{{ d.eventDay }}</b><span>{{ d.startLocal.slice(-5) }} – {{ d.endLocal.slice(-5) }}</span><b>{{ d.title }}</b><span>{{ d.course.location }}</span><span>{{ d.course.teacher }}</span></div>
          </div>
          <p v-if="tab==='draft' && rows.length">周次示例 1-16单、2-12双、1-3,5-12 · 改节次自动套用作息。手填起止时间（如 08:00）优先。</p>
        </fieldset>
        <footer>
          <span v-if="!isMonday" class="warning">请选择第一周的周一</span>
          <span v-else-if="rows.length>100 || dates.length>1500" class="warning">请分批导入，每批最多 100 行、1500 次课</span>
          <span v-else-if="invalid>=0" class="warning">核对第 {{ invalid+1 }} 行的课程、星期、周次或时间</span>
          <span v-else>{{ rows.length }} 行 · {{ dates.length }} 次课 <b v-if="overlaps" class="warning"> · 草稿内 {{ overlaps }} 处时间重叠</b></span>
          <button v-if="tab!=='draft'" class="push" :disabled="!!busy" @click="tab='draft'">返回校对</button>
          <button v-if="tab==='draft'" class="push dark" :disabled="!ready || !!busy" @click="tab='dates'">预览日期 →</button>
          <button v-if="tab==='dates'" class="yellow" :disabled="!ready || !!busy" @click="save">确认导入 {{ dates.length }} 次课</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.course-shade { position:fixed; inset:0; z-index:1300; background:#14222c66; display:grid; place-items:center; -webkit-app-region:no-drag; }
.course-box { width:min(1220px,96vw); background:#f7f9f8; color:#202628; box-shadow:0 12px 52px #17273440; border-top:4px solid #212829; font-size:13px; max-height:94vh; display:flex; flex-direction:column; }
header,footer,.tools,.preview { display:flex; align-items:center; gap:10px; flex-wrap:wrap }
header,footer { padding:14px 22px; background:white; }
header { border-bottom:1px solid #dce1e0; }
header strong { font-size:21px; border-left:6px solid #ffdc22; padding-left:10px; }
small,.line>span { font:12px var(--font-mono); color:#627076; }
footer { border-top:1px solid #dce1e0; }
fieldset { min-width:0; border:0; margin:0; padding:16px 22px; overflow:auto; display:flex; flex-direction:column; gap:10px; }
input,select,button { font:inherit; color:inherit; border:1px solid #cdd5d4; background:#fff; padding:7px; min-width:0; border-radius:2px; }
input:focus,select:focus { outline:2px solid #b99900 }
button { padding:8px 14px; cursor:pointer; font-weight:600; }
button:hover,.dark { background:#20262a; color:white; }
.yellow,.active,.dark:hover { background:#ffdf32; border-color:#ffdf32; color:#17232a; }
button:disabled { opacity:.46; cursor:default; }
.push { margin-left:auto; }
.tools select { max-width:185px; }
.grow { flex:1; }
p { margin:0; color:#586668; line-height:1.6; font-size:12px; }
.preview img { height:70px; max-width:50%; object-fit:contain }
.empty { text-align:center; padding:52px 0; background:radial-gradient(#c8d2d6 .7px,transparent 1px) 0 0/15px 15px; }
.empty strong { font-size:18px; display:block; margin-bottom:10px; }
.periods { display:grid; grid-template-columns:repeat(auto-fit,minmax(330px,1fr)); gap:9px; overflow:auto; }
.periods label { background:white; padding:6px; text-align:right; }
.grid { overflow:auto; min-height:126px; max-height:49vh; background:white; }
.line,.dates>div { display:grid; align-items:center; grid-template-columns:24px minmax(126px,1.45fr) 70px minmax(90px,.95fr) 103px 127px minmax(95px,1fr) minmax(72px,.75fr) 29px; gap:6px; padding:6px; border-bottom:1px solid #e5e9e8; min-width:850px; }
.line input,.line select,.line button { width:100%; padding:6px 4px; }
.pair { display:flex; gap:2px; align-items:center; }
.pair input::placeholder { color:#45595b }
.dates>div { grid-template-columns:76px 110px 120px 2fr 1.25fr 1fr; padding:11px; overflow-wrap:anywhere; }
.headings { position:sticky; top:0; background:#e4eae9; padding-block:10px; }
.bad { background:#ffe6db; }
.chosen { box-shadow:inset 4px 0 #f1cf07; background:#fff9d9; }
.warning { color:#ad411b }
</style>
