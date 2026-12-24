<script setup lang="ts">
import { computed } from 'vue'
import { dayIndex, halftone, type skyAtMinute, terrainProfile } from '../lib/landscape'

const props = defineProps<{
  day: string
  light: ReturnType<typeof skyAtMinute>
  moonPath: string
}>()
const { lines, sky } = terrainProfile()
const stars = [
  [354,125], [456,162], [502,99], [569,149], [628,38], [705,87], [787,66],
  [826,162], [907,118], [951,196], [556,204], [736,173], [877,213], [981,80],
]
const index = computed(() => dayIndex(props.day))
</script>

<template>
  <svg class="landscape" viewBox="0 0 1000 480" fill="none" aria-hidden="true" focusable="false">
    <defs v-once>
      <linearGradient id="land-ink" x1="0" x2="1" y1="0" y2=".3">
        <stop stop-color="#607278" stop-opacity="0"/>
        <stop offset=".44" stop-color="#667277" stop-opacity=".58"/>
        <stop offset=".78" stop-color="#445156" stop-opacity=".8"/>
        <stop offset="1" stop-color="#78888b" stop-opacity=".7"/>
      </linearGradient>
      <linearGradient id="land-fade" x1="0" x2="0" y1="0" y2="1">
        <stop offset=".25" stop-color="white"/>
        <stop offset=".62" stop-color="#ababab"/>
        <stop offset=".95" stop-color="black"/>
      </linearGradient>
      <mask id="land-mist"><rect width="1000" height="480" fill="url(#land-fade)"/></mask>
      <clipPath id="land-sky"><path :d="sky"/></clipPath>
      <radialGradient id="land-dusk">
        <stop stop-color="#ff9851" stop-opacity=".57"/>
        <stop offset="1" stop-color="#ffc775" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="land-night">
        <stop stop-color="#304c78"/>
        <stop offset=".48" stop-color="#607da6" stop-opacity=".72"/>
        <stop offset="1" stop-color="#8cacc6" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="land-bleed">
        <stop stop-color="white" stop-opacity=".29"/>
        <stop offset=".46" stop-color="white" stop-opacity=".24"/>
        <stop offset="1" stop-color="white" stop-opacity="0"/>
      </radialGradient>
      <mask id="land-print" maskUnits="userSpaceOnUse" x="-110" y="-110" width="220" height="220">
        <circle r="106" fill="url(#land-bleed)"/>
        <path v-for="(band,i) in halftone" :key="i" :d="band.path" stroke="white"
          stroke-linecap="round" :stroke-width="band.sunDiameter" :opacity="band.opacity"/>
      </mask>
      <radialGradient id="land-moon-base">
        <stop stop-color="white" stop-opacity=".32"/>
        <stop offset=".76" stop-color="white" stop-opacity=".27"/>
        <stop offset="1" stop-color="white" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="land-limb">
        <stop offset=".65" stop-color="white"/>
        <stop offset=".83" stop-color="white" stop-opacity=".83"/>
        <stop offset="1" stop-color="white" stop-opacity="0"/>
      </radialGradient>
      <mask id="land-limb-fade" maskUnits="userSpaceOnUse" x="-84" y="-84" width="168" height="168">
        <circle r="82" fill="url(#land-limb)"/>
      </mask>
      <filter id="land-soft-phase" filterUnits="userSpaceOnUse" x="-92" y="-92" width="184" height="184">
        <feGaussianBlur stdDeviation="1.6"/>
      </filter>
      <mask id="land-moon-print" maskUnits="userSpaceOnUse" x="-84" y="-84" width="168" height="168">
        <!-- 月牙的亮面靠近外沿，略保留底色和边缘网点。 -->
        <circle r="82" fill="url(#land-moon-base)"/>
        <g transform="scale(.88)" stroke="white" stroke-linecap="round">
          <path v-for="(band,i) in halftone" :key="i" :d="band.path"
            :stroke-width="band.moonDiameter" :opacity="band.opacity"/>
        </g>
      </mask>
      <linearGradient id="land-moon" x1="0" x2=".6" y1="0" y2="1">
        <stop stop-color="white"/>
        <stop offset="1" stop-color="#c7ebff"/>
      </linearGradient>
      <linearGradient id="land-earthshine" x1="0" x2=".5" y1="0" y2="1">
        <stop stop-color="#91a8ca"/>
        <stop offset="1" stop-color="#3b5379"/>
      </linearGradient>
      <g id="land-orbit" stroke="currentColor" stroke-width="1">
        <circle r="131" stroke-dasharray="2 5"/>
        <path d="M0 -142v22m-11-11h22M-142 0h22m240 0h22"/>
      </g>
    </defs>
    <defs>
      <mask id="land-stars" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="480">
        <rect width="1000" height="480" fill="white"/>
        <circle :transform="light.moon" :opacity="light.moonOpacity" r="84" fill="black"/>
        <circle :transform="light.sun" :opacity="light.sunOpacity" r="106" fill="black"/>
      </mask>
      <linearGradient id="land-sun" x1="0" x2="0" y1="0" y2="1">
        <stop :stop-color="light.sunTop"/>
        <stop offset="1" :stop-color="light.sunBase"/>
      </linearGradient>
    </defs>
    <g clip-path="url(#land-sky)">
      <g v-once stroke="#627378" opacity=".44">
        <path d="M364 250h39m-20-19v39M880 77h26m-13-13v26"/>
        <path d="M105 250h895M383 118v325M893 10v455" stroke-dasharray="2 6"/>
      </g>
      <g v-if="light.night > 0" :opacity="light.night">
        <ellipse cx="735" cy="218" rx="496" ry="219" fill="url(#land-night)"/>
        <g v-once fill="#f5fcff" mask="url(#land-stars)">
          <circle v-for="([x,y],i) in stars" :key="i" :cx="x" :cy="y" :r="i % 3 ? 1.2 : 2"/>
          <path v-for="(p,i) in ['517 176','778 129','939 154','591 82']" :key="p"
            :transform="'translate(' + p + ') scale(' + (i % 2 ? .85 : .6) + ')'"
            d="M0 -11Q1 -1 8 0Q1 1 0 11Q-1 1 -8 0Q-1 -1 0 -11"/>
        </g>
      </g>
      <ellipse v-if="light.twilight > 0" :transform="light.sun" rx="315" ry="209"
        :opacity="light.twilight" fill="url(#land-dusk)"/>
      <g v-if="light.sunOpacity > 0" :transform="light.sun" :opacity="light.sunOpacity">
        <use href="#land-orbit" color="#657379" opacity=".56"/>
        <circle r="106" fill="url(#land-sun)" mask="url(#land-print)"/>
      </g>
      <g v-if="light.moonOpacity > 0" :transform="light.moon" :opacity="light.moonOpacity">
        <use href="#land-orbit" color="#496484" opacity=".24" transform="scale(.86)"/>
        <g mask="url(#land-moon-print)">
          <g mask="url(#land-limb-fade)">
            <circle r="82" fill="url(#land-earthshine)"/>
            <path :d="moonPath" fill="url(#land-moon)" filter="url(#land-soft-phase)"/>
          </g>
        </g>
      </g>
    </g>
    <g v-once>
      <g mask="url(#land-mist)" fill="#f2f4f3" stroke="url(#land-ink)" stroke-linejoin="round">
        <path v-for="(line,i) in lines" :key="i" :d="line" :stroke-width="i % 6 ? .65 : 1.35"/>
      </g>
      <path d="M312 73H429L449 93" stroke="#637075"/>
      <path d="m449 87 6 6-6 6-6-6z" fill="#202629" stroke="white" stroke-width="1.5"/>
    </g>
    <text x="312" y="63" font-size="13" font-weight="600" letter-spacing="1.4" fill="#445257">
      DAY {{ String(index.ordinal).padStart(3, '0') }} / {{ index.count }}
    </text>
  </svg>
</template>

<style scoped>
.landscape {
  position: absolute;
  right: 0;
  bottom: calc(-1 * var(--dock-clearance));
  width: min(76%, 142vh, 1400px);
  opacity: .82;
  pointer-events: none;
  font-family: var(--font-mono);
  mask-image: linear-gradient(90deg, transparent, #000 36%);
}
</style>
