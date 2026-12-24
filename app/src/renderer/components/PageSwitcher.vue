<script setup lang="ts">
import { usePageStore } from '../stores/page'
import { useGuideStore } from '../stores/guide'
import { contextTopic } from '../guide/context'

const page = usePageStore()
const guide = useGuideStore()
const pages = [
  { id: 'board', label: '白板', go: page.goBoard },
  { id: 'calendar', label: '日历', go: page.goCalendar },
  { id: 'resources', label: '资源库', go: page.goResources },
  { id: 'help', label: '帮助', go: () => guide.manual(contextTopic(page.currentPage)) },
  { id: 'settings', label: '设置', go: page.openSettings },
] as const
</script>

<template>
  <nav class="page-switcher" data-page-switcher aria-label="主页面切换">
    <div class="page-switcher__mark" aria-hidden="true">
      <svg viewBox="0 0 44 40" fill="currentColor">
        <path d="M1 32 20 3h9L10 32Zm13 0L32 5l5 7-13 20Z"/>
        <path fill="var(--signal)" d="m29 32 8-12 6 12Z"/>
      </svg>
    </div>
    <button
      v-for="item in pages"
      :key="item.id"
      class="page-switcher__button"
      :class="{ 'is-active': page.currentPage === item.id }"
      :data-page-switch="item.id === 'settings' || item.id === 'help' ? undefined : item.id"
      :data-help-open="item.id === 'help' ? '' : undefined"
      :data-settings-open="item.id === 'settings' ? '' : undefined"
      type="button"
      :aria-current="page.currentPage === item.id ? 'page' : undefined"
      :aria-label="item.label"
      :title="item.id === 'help' ? '使用手册 (F1)' : page.compactNav ? item.label : undefined"
      @click="item.go()"
    >
      <svg class="page-switcher__icon" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true">
        <g v-if="item.id === 'board'">
          <path d="M3 4h18v12l-4 4H3zM9 4v16M9 10h12M16 20v-5h5"/>
          <path d="M5 7h2m-2 3h2" stroke-width="1.4"/>
        </g>
        <g v-else-if="item.id === 'calendar'">
          <path d="M3 5h18v16H3zM3 10h18M7 2v6m10-6v6"/>
          <path d="M6 14h3m2 0h3m2 0h2M6 17h3m2 0h3"/>
        </g>
        <g v-else-if="item.id === 'resources'">
          <path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>
        </g>
        <g v-else-if="item.id === 'help'">
          <circle cx="12" cy="12" r="9.4"/>
          <path d="M9 9a3 3 0 1 1 4.5 2.6Q12 12.4 12 14m0 2v1.6" stroke-width="2"/>
        </g>
        <g v-else>
          <path d="m9 3 .8-1h4.4l.8 2.2 2.2 1.3 2.4-.2 2.1 3.8-1.5 2v2l1.5 2-2.1 3.7-2.4-.2-2.2 1.2-.8 2.2H9.8L9 19.8l-2.2-1.2-2.4.2-2.1-3.7 1.5-2v-2l-1.5-2 2.1-3.8 2.4.2L9 4.2Z"/>
          <circle cx="12" cy="12" r="3.4"/>
        </g>
      </svg>
      <span class="page-switcher__label">{{ item.label }}</span>
    </button>
    <button type="button" class="rail-fold" :aria-expanded="!page.compactNav"
      :title="page.compactNav ? '展开导航' : '收起导航'" :aria-label="page.compactNav ? '展开导航' : '收起导航'"
      @click="page.toggleNav()">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <path d="M11 6l-6 6 6 6M19 6l-6 6 6 6"/>
      </svg>
    </button>
  </nav>
</template>

<style scoped>
.page-switcher {
  position: fixed;
  inset: 0 auto 0 0;
  z-index: 42;
  display: flex;
  align-items: center;
  flex-direction: column;
  width: var(--rail);
  padding: 0 9px 16px;
  gap: 8px;
  background: linear-gradient(165deg,#24282b,#191c1f 58%,#212528);
  color: #f3f4f4;
}
.page-switcher__mark {
  display: grid;
  place-items: center;
  width: 100%;
  height: var(--mast);
  margin-bottom: 20px;
  border-bottom: 1px solid #ffffff26;
  -webkit-app-region: drag;
}
.page-switcher__mark svg { width: min(38px, 85%); }
.page-switcher button {
  position: relative;
  width: 100%;
  border: none;
  background: none;
  color: #bfc5c7;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: color .16s, background-color .16s;
}
.page-switcher__button {
  gap: 6px;
  flex-direction: column;
  height: 72px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 1px;
  clip-path: polygon(0 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%);
}
.page-switcher__button[data-help-open] { margin-top: auto; }
.page-switcher__icon { width: 24px; height: 24px; transition: transform .18s ease; }
.page-switcher button:hover { color: #fff; background: #ffffff12; }
.page-switcher button:focus-visible { outline: 2px solid white; outline-offset: -3px; }
.page-switcher__button:hover .page-switcher__icon { transform: translateY(-2px); }
.page-switcher__button.is-active {
  color: #151718;
  background: var(--signal);
}
.page-switcher__button.is-active::after {
  content: '';
  position: absolute;
  inset: 5px 5px auto auto;
  width: 4px;
  height: 4px;
  background: currentColor;
}
.rail-fold { height: 40px; }
.rail-fold[aria-expanded="false"] svg { transform: rotate(180deg); }
.nav-compact .page-switcher { padding-inline: 7px; }
.nav-compact .page-switcher__button { height: 48px; }
.nav-compact .page-switcher__label { display:none; }
</style>
