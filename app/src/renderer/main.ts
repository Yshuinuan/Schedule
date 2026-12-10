import { createPinia } from 'pinia'
import { createApp } from 'vue'

import App from './App.vue'

// 阶段 0 只挂载 Vue + Pinia 空壳；业务 store 由 P2 在其模块内创建。
const app = createApp(App)
app.use(createPinia())
app.mount('#app')
