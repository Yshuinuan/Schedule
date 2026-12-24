<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useGuideStore } from '../stores/guide'
import { topics, searchTopics, type Topic } from './topics'

const emit=defineEmits<{zoom:[url:string]}>()
const guide = useGuideStore()
const query = ref('')
const field = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const article = ref<HTMLElement>()
const groups = Array.from(new Set(topics.map(item=>item.group)))
const selected = ref(topics.find(item=>item.id===guide.topic) ?? topics[0])
const section = computed(()=>selected.value.group)
const results = computed(()=>searchTopics(query.value))
const searching = computed(()=>!!query.value.trim())
const index = computed(()=>results.value.findIndex(item=>item.id===selected.value.id))
const count = (n:number)=>String(n).padStart(2,'0')
const inForm = !!document.querySelector('[aria-modal=true], .board-bg__editor')
function select(item:Topic) {
  selected.value=item
  if(article.value) article.value.scrollTop=0
}
function reveal(){
  const item=list.value?.querySelector<HTMLElement>('[aria-current=true]')
  item?.scrollIntoView?.({block:'nearest'})
}
function turn(n:number) {
  const item=results.value[index.value+n]
  if(item) { select(item); void nextTick(reveal) }
}
watch(query, () => {
  if (searching.value && results.value.length) select(results.value[0])
  if (list.value) list.value.scrollTop=0
  void nextTick(reveal)
})
onMounted(()=>{field.value?.focus(); reveal()})
</script>

<template>
  <div class="manual" data-manual @keydown.ctrl.f.prevent="field?.select()">
    <header>
      <h1>使用手册 <span class="code">USER GUIDE</span></h1>
      <label class="search">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input ref="field" v-model="query" data-help-search aria-label="搜索使用手册" placeholder="搜索功能或问题，例如「拖错了」"
          @keydown.down.prevent="turn(1)" @keydown.up.prevent="turn(-1)"
          @keydown.enter="!$event.isComposing && article?.focus()"/>
        <button v-if="query" type="button" aria-label="清空搜索" @click="query=''; field?.focus()">×</button>
        <kbd v-else>Ctrl F</kbd>
      </label>
      <button v-if="!inForm" class="replay" data-help-replay @click="guide.tour()">▷ 新手练习</button>
      <button class="close" data-help-close aria-label="关闭使用手册" @click="guide.close()">×</button>
    </header>
    <nav ref="list" aria-label="手册目录">
      <div class="navtitle">{{ searching?'搜索结果':'目录' }} <span class="code">{{ count(results.length) }}</span></div>
      <template v-if="!searching">
        <div v-for="(group,i) in groups" :key="group">
          <button class="group" :class="{active:section===group}" :aria-expanded="section===group"
            @click="select(topics.find(t=>t.group===group)!)">
            <span class="code">{{ count(i+1) }}</span>{{ group }}<b>{{ section===group?'−':'＋' }}</b>
          </button>
          <template v-if="section===group">
            <button v-for="t in topics.filter(t=>t.group===group)" :key="t.id" class="topic"
              :aria-current="selected.id===t.id" :data-topic="t.id" @click="select(t)">{{ t.title }}</button>
          </template>
        </div>
      </template>
      <button v-for="t in searching ? results : []" :key="t.id" class="result" :data-topic="t.id"
        :aria-current="selected.id===t.id" @click="select(t)"><small>{{ t.group }}</small>{{ t.title }}</button>
      <button v-if="searching" class="reset" @click="query=''">← 返回全部目录</button>
    </nav>
    <div v-if="results.length" class="page">
      <article ref="article" tabindex="-1" :data-article="selected.id">
        <div class="meta"><span class="code">{{ count(groups.indexOf(section)+1) }}</span> {{ section }} <i></i></div>
        <h2 aria-live="polite">{{ selected.title }}</h2>
        <button class="photo" data-help-image aria-label="放大操作截图" @click="emit('zoom',selected.image)">
          <img :key="selected.id" :src="selected.image" :alt="selected.title+' · 界面示例'" draggable="false"/>
          <small>⛶ 放大</small>
        </button>
        <ol>
          <li v-for="(line,i) of selected.steps" :key="line"><span class="code">{{ count(i+1) }}</span>{{ line }}</li>
        </ol>
      </article>
      <footer>
        <button :disabled="index<=0" @click="turn(-1)">← 上一篇</button>
        <span class="code">{{ count(index+1) }} / {{ count(results.length) }}</span>
        <button :disabled="index+1>=results.length" @click="turn(1)">下一篇 →</button>
      </footer>
    </div>
    <section v-else class="empty">
      <h2>没有找到相关说明</h2><p>换一个关键词，或试试下面的问题</p>
      <button v-for="key in ['拖错了','怎么改日期','课表识别','文件导出']" :key="key" @click="query=key">{{ key }}</button>
    </section>
  </div>
</template>

<style scoped>
.manual { width:min(1150px,94vw); height:min(860px,90vh); background:#fbfcfa; display:grid;
  grid-template-columns:clamp(222px,22vw,265px) minmax(0,1fr); grid-template-rows:70px minmax(0,1fr);
  box-shadow:0 22px 90px #0004; border-top:4px solid #171c1e; }
header,h1,.search,.navtitle,.group,.meta,footer { display:flex; align-items:center; }
header { grid-column:1/-1; padding:0 23px; gap:20px; border-bottom:1px solid #ced4d5; }
h1 { font-size:21px; gap:11px; white-space:nowrap; }
h1::before,.meta::before { content:''; width:6px; height:20px; background:var(--signal); transform:skew(-15deg); }
h1 span { color:#6a787d; }
.search { flex:1; gap:9px; padding:7px 11px; background:white; border:1px solid #bdc6c8; color:#536166; max-width:510px; margin:auto; }
.search:focus-within { border-color:#23292c; box-shadow:0 2px var(--signal); }
.search input { flex:1; min-width:0; font:inherit; font-size:13px; border:none; outline:none; color:#161c1e; background:transparent; }
.search button { font-size:20px; line-height:1; }
kbd { font:11px var(--font-mono); border:1px solid #d8dede; padding:2px 4px; }
.manual .replay { background:#202628; color:white; padding:7px 14px; font-size:13px; }
.manual .replay:hover,.empty button:hover { background:var(--signal); color:#1e2325; }
.manual .close { font-size:24px; width:32px; }
nav { background:#eff2f1; border-right:1px solid #dbe0df; padding:12px; overflow:auto; scrollbar-width:thin; }
.navtitle { justify-content:space-between; padding:2px 10px 10px; color:#697579; font-size:12px; }
nav button { width:100%; text-align:left; display:block; }
.manual .group { display:flex; gap:12px; padding:10px 12px; font-weight:650; }
.group b { margin-left:auto; font-size:12px; }
.group span { color:#708084; }
.manual .active { background:#22282b; color:white; }
.active span { color:var(--signal); }
.manual .topic, .manual .result { font-size:13px; padding:8px 10px 8px 20px; }
.manual .result { border-bottom:1px solid #d8dfdf; padding:9px 10px; }
.result small { display:block; color:#647479; }
nav button:not(.active):hover,footer button:enabled:hover,.close:hover { background:#e0e6e5; }
.manual [aria-current=true] { background:#fff; box-shadow:inset 4px 0 var(--signal); font-weight:700; }
.manual .reset { font-size:12px; text-align:center; padding:10px; }
.page { display:grid; grid-template-rows:minmax(0,1fr) 49px; min-height:0; }
article { overflow:auto; padding:clamp(16px,2.8vh,30px) clamp(22px,3vw,46px) 16px; outline:none; scrollbar-width:thin; }
.meta { gap:8px; color:#596a70; font-size:12px; font-weight:600; }
.meta::before { height:12px; width:4px; }
.meta i { flex:1; height:1px; background:#d9dedd; margin-left:8px; }
.manual h2 { font-size:clamp(22px,2vw,29px); margin:4px 0 14px; line-height:1.45; }
.manual .photo { position:relative; width:100%; display:grid; place-items:center; height:clamp(204px,38vh,400px);
  border:1px solid #d4dbdb; background:radial-gradient(#9aabab40 1px,transparent 1px) 0 0/16px 16px,#edf1f0; cursor:zoom-in; }
.photo img { position:absolute; width:100%; height:100%; inset:0; object-fit:contain; }
.photo small { position:absolute; bottom:8px; right:8px; background:#20282cde; color:white; font-size:11px; padding:3px 8px; }
.photo:hover small { background:var(--signal);color:#161c1f; }
ol { display:grid; gap:11px; list-style:none; margin:20px 0 0; padding:0; }
li { display:flex; align-items:baseline; gap:12px; line-height:1.75; }
li .code { padding:3px 5px; background:#e8eeed; color:#415155; }
footer { justify-content:space-between; border-top:1px solid #dce2e1; padding:0 22px; font-size:13px; }
footer span { color:#657379; }
.manual footer button { padding:5px 9px; }
footer button:disabled { opacity:.35; cursor:default; }
.empty { margin:auto; text-align:center; }
.empty p { color:#647478; }
.empty button { padding:6px 10px; margin:12px 4px; border:1px solid #d5dddd; }
@media(max-height:720px) {
  .manual { height:94vh; grid-template-rows:56px minmax(0,1fr); }
  .manual .photo { height:33vh; }
  ol { gap:7px; margin-top:12px; }
  .page { grid-template-rows:minmax(0,1fr) 40px; }
}
</style>
