<script setup lang="ts">
// 阶段 0 占位壳：验证 Electron + preload + Vue + Pinia 启动链路。
// P2 会重写本文件并接管 src/renderer/ 其余部分。
</script>

<template>
  <main class="app-shell">
    <p class="app-shell__hint">工程启动成功</p>
  </main>
</template>

<style>
:root {
  /* 板面与纸张（02·视觉与交互设计 第 08 节） */
  --color-board-bg: #faf9f4;
  --color-ink: #304247;
  --color-note-yellow: #fff0bd;
  --color-task-blue: #e1edf5;
  --color-subtask-purple: #ebe4f4;
  --color-paper-white: #ffffff;

  /* 强调与状态 */
  --color-accent: #356559;
  --color-error: #963f38;

  /* 字体与字号 */
  --font-sans: 'Microsoft YaHei', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', sans-serif;
  --text-page-title: 20px;
  --text-panel-title: 16px;
  --text-body: 14px;
  --line-height-body: 22px;
  --text-aux: 12px;
  --font-weight-semibold: 600;

  /* 间距、圆角、点击区 */
  --space-control: 8px;
  --space-group: 16px;
  --space-panel: 16px;
  --radius-panel: 10px;
  --icon-size: 20px;
  --hit-area-min: 36px;

  /* 动效与层次 */
  --duration-panel: 160ms;
  --shadow-panel: 0 2px 8px rgba(48, 66, 71, 0.12);
}

html,
body,
#app {
  height: 100%;
  margin: 0;
}

body {
  font-family: var(--font-sans);
  color: var(--color-ink);
  background: var(--color-board-bg);
}

.app-shell {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  background: var(--color-board-bg);
}

.app-shell__hint {
  font-size: var(--text-page-title);
  font-weight: var(--font-weight-semibold);
}
</style>
