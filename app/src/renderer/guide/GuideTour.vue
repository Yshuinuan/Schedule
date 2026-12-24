<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useGuideStore } from '../stores/guide'

const guide = useGuideStore()
const steps = [
  ['[data-board-schedule]', '每天，从白板开始', '左侧按时间列出今天的日程，右边留给便签。顶部箭头可以翻到其他日期。用一分钟试试，练习不会写入日程。'],
  ['[data-board-dock] button', '写下第一张便签', '从「新建」选普通便签，勾选「今天上板」就能直接贴到今天。试着改一下下面的示例，按 Enter 继续。'],
  ['[data-tray-drop-target]', '把便签拖回去', '按住这张示例便签，拖到左下角「便签框」按钮。等按钮变黄再松手，便签就收好了。'],
  ['[data-board-canvas]', '任务有自己的进度', '需要跟踪进度时，新建「独立任务」。试点下方的空心圆，看看能记录什么。右上角箭头还能修改期限和优先级。'],
  ['[data-page-switch=calendar]', '从日历回到某一天', '周历里，点顶部日期就能打开那天的白板。月历里双击日期格。安排上课时间，可以从日历右上角的「＋ 课程」开始。'],
  ['[data-page-switch=resources]', '让资料跟着任务走', '把文件拖进应用就能导入资源库。右键便签选「关联资源」，以后在便签上就能找到文件，也可以导出。'],
  ['.global-tools', '准备好开始了', '右下角可以打开 AI 助手和番茄钟。遇到不熟悉的操作，按 F1 查看当前功能，或点侧栏「帮助」搜索。'],
] as const
const index = ref(0)
const last = steps.length - 1
const step = computed(() => steps[index.value])
const note = ref('明天带上展示材料')
const status = ref('')
const panel = ref<HTMLElement>()
const over = ref(false)
const pointer = ref<{x:number; y:number; id:number} | null>(null)
const placed = ref(false)
const message = ref('')
const ring = ref<Record<string,string>>({})
const position = ref<Record<string,string>>({})
let timer: ReturnType<typeof setTimeout> | undefined
let observer: ResizeObserver | undefined
function align() {
  const anchor = document.querySelector(step.value[0])
  const rect = anchor?.getBoundingClientRect()
  // 进度练习自带示例卡，无需白板上已有任务。
  const spotlight = index.value !== 3 && rect && rect.width > 0
  ring.value = spotlight ? {left:rect.left-6+'px', top:rect.top-6+'px', width:rect.width+12+'px', height:rect.height+12+'px'} : {display:'none'}
  if (!panel.value) return
  const {offsetWidth:w,offsetHeight:h}=panel.value
  const pad=24
  let x=(innerWidth-w)/2
  let y=(innerHeight-h)/2
  if (spotlight) {
    if (rect.left < innerWidth/2) x = Math.max(x,rect.right+32)
    else x = Math.min(x,rect.left-w-32)
    if (rect.top>innerHeight*.72) y = Math.min(y,rect.top-h-26)
  }
  position.value = { left:Math.max(pad,Math.min(x,innerWidth-w-pad))+'px',top:Math.max(pad,Math.min(y,innerHeight-h-pad))+'px' }
}
function go(n:number) {
  if (n>last) { guide.close(); return }
  if (n<0) return
  clearTimeout(timer)
  pointer.value=null
  over.value=placed.value=false
  message.value=status.value=''
  index.value=n
}
watch(index, async () => {
  await nextTick()
  align()
  const input=panel.value?.querySelector('input')
  if (input) input.select()
  else panel.value?.focus({ preventScroll:true })
})
onMounted(() => {
  align()
  panel.value?.focus()
  window.addEventListener('resize',align)
  if (typeof ResizeObserver !== 'undefined' && panel.value) {
    observer = new ResizeObserver(align)
    observer.observe(panel.value)
  }
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  window.removeEventListener('resize',align)
  observer?.disconnect()
})
function grab(e:PointerEvent) {
  if(e.button!==0 || pointer.value || placed.value)return
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  pointer.value={x:e.clientX,y:e.clientY,id:e.pointerId}
  message.value=''
}
function move(e:PointerEvent) {
  if(pointer.value?.id!==e.pointerId)return
  pointer.value={x:e.clientX,y:e.clientY,id:e.pointerId}
  const t=document.querySelector('[data-tray-drop-target]')?.getBoundingClientRect()
  over.value=!!t && e.clientX>=t.left && e.clientX<=t.right && e.clientY>=t.top && e.clientY<=t.bottom
}
function cancel() {
  pointer.value=null
  over.value=false
}
function collect() {
  if(placed.value)return
  placed.value=true
  message.value='已收回。再用时，从便签框拖回白板即可。'
  timer=setTimeout(()=>go(3),1250)
}
function drop(e:PointerEvent) {
  if(pointer.value?.id!==e.pointerId)return
  move(e)
  if(over.value)collect()
  else message.value='松手位置在按钮外，再试一次或点下一步。'
  cancel()
}
</script>

<template>
  <div class="tour" data-tour :class="{solid:ring.display}">
    <div class="ring" :class="{target:over || placed}" :style="ring" aria-hidden="true">
      <strong v-if="over || placed">{{ placed?'✓ 已收回':'松手收回' }}</strong>
    </div>
    <section ref="panel" :style="position" tabindex="-1" @keydown.esc="cancel">
      <header><i></i><b class="code">QUICK START</b><span class="code">0{{ index+1 }} / 0{{ steps.length }}</span>
        <button type="button" data-tour-skip @click="guide.close()">{{ index===last?'关闭':'跳过引导' }} ×</button></header>
      <div :key="index" class="copy" aria-live="polite">
        <h2>{{ step[1] }}</h2>
        <p>{{ step[2] }}</p>
        <div v-if="index===1" class="sample">
          <label>示例便签<input v-model="note" maxlength="36" aria-label="示例便签" @keydown.enter.prevent="!$event.isComposing && go(2)" /></label>
        </div>
        <div v-if="index===2" class="practice">
          <button type="button" class="sample paper" data-practice :style="{visibility: pointer || placed ? 'hidden':'visible'}"
            @pointerdown="grab" @pointermove="move" @pointerup="drop" @pointercancel="cancel" @lostpointercapture="cancel"
            @keydown.enter.prevent="collect" @keydown.space.prevent="collect">
            <small>⠿ 拖动示例便签</small>{{ note.trim() || '展示材料' }}
          </button>
          <span>{{ message || '也可以选中便签后按空格键收回' }}</span>
        </div>
        <div v-if="index===3" class="sample task">
          <button type="button" data-practice-status @click="status = status ? '' : 'choose'">{{ status==='done'?'◉ 完成':status==='part'?'◐ 部分完成':'◯ 未完成' }} ⌄</button>
          <b>准备设计课展示</b>
          <div v-if="status==='choose'" class="choices">
            <button @click="status='part'">部分完成</button><button @click="status='done'">完成</button>
          </div>
          <small v-else-if="status">{{ status==='part'?'记录投入分钟和进展，下次接着做。':'完成时可以留下一段总结，在复盘里回看。' }}</small>
        </div>
      </div>
      <footer>
        <button v-if="index" type="button" @click="go(index-1)">‹ 上一步</button>
        <span v-else class="caption">随时可在设置中重温</span>
        <button v-if="index===last" @click="guide.manual('board')">看手册</button>
        <button class="action" type="button" data-tour-next @click="go(index+1)">{{ index===last?'开始使用':index===0?'开始练习 →':'下一步 →' }}</button>
      </footer>
      <div class="progress"><i v-for="(_,i) in steps" :key="i" :class="{passed:i<=index}"></i></div>
    </section>
    <div v-if="pointer" class="sample paper moving" :class="{small:over}"
      :style="{left:pointer.x+'px',top:pointer.y+'px'}"><small>⠿ 示例便签</small>{{ note.trim() || '展示材料' }}</div>
  </div>
</template>

<style scoped>
.tour { position:absolute; inset:0; overflow:hidden; user-select:none; }
.solid { background:#111a22a6; }
.ring { position:absolute; border:2px solid var(--signal); border-radius:5px; box-shadow:0 0 0 200vmax #10181faa; pointer-events:none; }
.target { background:var(--signal); color:#161b1f; display:grid; place-items:center; }
section { position:absolute; width:min(432px,90vw); max-height:calc(100vh - 48px); overflow:auto; padding:21px 26px 22px; outline:none;
  background:#fbfcfa; border-top:4px solid #1e2528; box-shadow:0 20px 80px #09161948,0 2px 8px #07161a28; }
header,footer,.progress,.choices { display:flex; align-items:center; gap:12px; }
header { color:#647178; font-size:12px; }
header i { background:var(--signal); width:7px; height:15px; transform:skew(-19deg); }
header b { color:#222a2d; }
header button { margin-left:auto; }
button:hover { color:#111; text-decoration:underline; }
.copy { padding:20px 0; }
.copy h2 { font-size:24px; margin-bottom:9px; font-weight:750; }
.copy p { color:#47555b; line-height:1.9; }
footer { padding-top:16px; border-top:1px solid #d6dcdd; }
footer :first-child { margin-right:auto; }
.caption,.practice span { font-size:12px; color:#626f76; }
.progress { gap:3px; position:absolute; inset:auto 0 0; }
.progress i { height:4px; background:#dfe4e5; flex:1; }
.progress .passed { background:var(--signal); }
.tour .sample { background:linear-gradient(110deg,#fff9d8,#fff2b0); padding:13px 16px; box-shadow:0 2px 6px #27364118; text-align:left; margin-top:16px; color:#20272a; border:1px solid #40340014; }
.sample label,.sample small { display:block; font-size:12px; color:#595c46; }
.sample input { width:100%; font:600 16px/2 var(--font-sans); display:block; padding:8px 0; color:#1e262a; border:0; background:transparent; }
.tour .paper { width:220px; height:95px; display:block; overflow:hidden; overflow-wrap:anywhere; cursor:grab; touch-action:none; margin:16px auto 12px; font-size:16px; font-weight:600; text-decoration:none; }
.practice { text-align:center; }
.tour .moving { position:fixed; margin:0; transform:translate(-50%,-50%); pointer-events:none; }
.tour .small { transform:translate(-50%,calc(-50% - 76px)) scale(.36); }
.tour .task { background:#e4eff3; }
.task b,.task small { display:block; margin-top:7px; }
.task button { font-size:13px; font-weight:600; }
.choices button { background:white; padding:5px 10px; margin-top:8px; }
@media(prefers-reduced-motion:no-preference) {
  .moving { transition:transform .15s ease-out; }
  .copy { animation:enter .18s ease-out; }
}
@keyframes enter { from {opacity:0; transform:translateY(5px)} }
</style>
