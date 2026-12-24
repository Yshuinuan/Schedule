import { createPinia } from 'pinia'
import { createApp } from 'vue'

import App from './App.vue'
import { useGuideStore } from './stores/guide'
import './styles/tokens.css'
import './styles/surface.css'
import './styles/controls.css'

const app = createApp(App)
app.use(createPinia())
app.mount('#app')
useGuideStore().start()
