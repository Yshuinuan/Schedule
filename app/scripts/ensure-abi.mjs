#!/usr/bin/env node
/**
 * ensure-abi.mjs —— better-sqlite3 原生模块可用性守卫（幂等）
 *
 * 用法：
 *   node scripts/ensure-abi.mjs node       # 给 `npm test`（Vitest 跑在 Node 上）
 *   node scripts/ensure-abi.mjs electron   # 给 `npm run dev` / build / dist:win（Electron）
 *
 * 当前依赖 better-sqlite3@13.2.0 是 N-API 预编译包（NAPI_VERSION=10，napi 模块 ABI
 * 稳定），同一份 prebuilds/win32-x64.node 同时被 Node 24 与 Electron 45 加载，正常
 * 情况探测直接通过（毫秒级跳过）。只有探测确实失败时（换 Electron 大版本、prebuild
 * 缺失、二进制损坏）才重建，避免每次回归都编译 1–2 分钟。
 *
 * 失败时不静默：打印探测原因与重建命令输出，最终以非 0 退出并给出可操作建议。
 */

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const LOG_PREFIX = '[ensure-abi]'

const RUNTIME = process.argv[2]
if (RUNTIME !== 'node' && RUNTIME !== 'electron') {
  fail(`用法：node scripts/ensure-abi.mjs <node|electron>，收到：${String(RUNTIME)}`)
}

function log(message) {
  console.log(`${LOG_PREFIX} ${message}`)
}

function fail(message) {
  console.error(`${LOG_PREFIX} 失败：${message}`)
  console.error(
    `${LOG_PREFIX} 建议：确认已执行 npm ci；若在 Windows 上需要源码编译，请确认已安装 Visual Studio Build Tools（C++ 工作负载）与 Python。`,
  )
  process.exit(1)
}

function reasonOf(error) {
  if (error instanceof Error) return error.message.split('\n')[0]
  return String(error)
}

function formatMs(ms) {
  return `${(ms / 1000).toFixed(2)}s`
}

/** Node 运行期探测：直接在当前进程 require 并打开 :memory: 库。 */
function probeNode() {
  try {
    const requireFromApp = createRequire(join(APP_DIR, 'package.json'))
    const Database = requireFromApp('better-sqlite3')
    const db = new Database(':memory:')
    try {
      db.prepare('SELECT 1 AS ok').get()
    } finally {
      db.close()
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: reasonOf(error) }
  }
}

/** Electron 运行期探测：以 ELECTRON_RUN_AS_NODE 启动 Electron 进程加载同一模块。 */
function probeElectron() {
  let electronPath
  try {
    electronPath = createRequire(join(APP_DIR, 'package.json'))('electron')
  } catch (error) {
    return { ok: false, reason: `无法解析 electron 可执行文件：${reasonOf(error)}` }
  }
  if (typeof electronPath !== 'string') {
    return { ok: false, reason: 'electron 包未返回可执行文件路径（可能未完成安装）' }
  }

  const code = [
    "const Database = require('better-sqlite3');",
    "const db = new Database(':memory:');",
    "db.prepare('SELECT 1 AS ok').get();",
    'db.close();',
    "console.log('PROBE_OK napi=' + process.versions.napi + ' modules=' + process.versions.modules);",
  ].join(' ')

  const result = spawnSync(electronPath, ['-e', code], {
    cwd: APP_DIR,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })

  if (result.error) {
    return { ok: false, reason: `启动 Electron 探测进程失败：${reasonOf(result.error)}` }
  }
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.status === 0 && output.includes('PROBE_OK')) {
    return { ok: true, detail: output.split('\n').at(-1) ?? '' }
  }
  return {
    ok: false,
    reason: `Electron 探测退出码 ${String(result.status)}：${output.length > 0 ? output : '(无输出)'}`,
  }
}

function runCommand(command, label) {
  log(`执行重建：${label}`)
  const startedAt = Date.now()
  const result = spawnSync(command, {
    cwd: APP_DIR,
    stdio: 'inherit',
    shell: true,
    timeout: 600_000,
    env: { ...process.env },
  })
  const cost = Date.now() - startedAt
  if (result.error) {
    console.error(`${LOG_PREFIX} 重建命令启动失败（${label}）：${reasonOf(result.error)}`)
    return { ok: false, cost }
  }
  if (result.status !== 0) {
    console.error(`${LOG_PREFIX} 重建命令失败（${label}），退出码 ${String(result.status)}`)
    return { ok: false, cost }
  }
  log(`重建完成（${label}），耗时 ${formatMs(cost)}`)
  return { ok: true, cost }
}

/** 探测失败时按运行期选择重建命令；Electron 先试官方 electron-rebuild，再回退 N-API 源码构建。 */
function rebuildStrategies(runtime) {
  if (runtime === 'node') {
    return [
      {
        label: 'npm rebuild better-sqlite3 --build-from-source',
        command: 'npm rebuild better-sqlite3 --build-from-source',
      },
    ]
  }
  return [
    {
      label: 'npx --yes @electron/rebuild -f -w better-sqlite3',
      command: 'npx --yes @electron/rebuild -f -w better-sqlite3',
    },
    {
      label: 'npm rebuild better-sqlite3 --build-from-source（N-API 回退，Node/Electron 通用）',
      command: 'npm rebuild better-sqlite3 --build-from-source',
    },
  ]
}

function probe(runtime) {
  return runtime === 'node' ? probeNode() : probeElectron()
}

const probeStartedAt = Date.now()
const initial = probe(RUNTIME)
const probeCost = Date.now() - probeStartedAt

if (initial.ok) {
  const detail = initial.detail === undefined ? '' : `（${initial.detail}）`
  log(`better-sqlite3 已匹配 ${RUNTIME} 运行期，跳过重建${detail}，探测耗时 ${formatMs(probeCost)}`)
  process.exit(0)
}

log(`${RUNTIME} 运行期探测失败，需要重建：${initial.reason}`)

const rebuildStartedAt = Date.now()
let rebuilt = false
for (const strategy of rebuildStrategies(RUNTIME)) {
  const outcome = runCommand(strategy.command, strategy.label)
  if (!outcome.ok) continue
  const recheck = probe(RUNTIME)
  if (recheck.ok) {
    rebuilt = true
    break
  }
  console.error(`${LOG_PREFIX} 重建后探测仍失败：${recheck.reason}`)
}

const totalCost = Date.now() - rebuildStartedAt
if (!rebuilt) {
  fail(
    `better-sqlite3 无法在 ${RUNTIME} 运行期加载（已尝试全部重建策略，耗时 ${formatMs(totalCost)}）。`,
  )
}

const finalDetail = probe(RUNTIME).detail
log(
  `better-sqlite3 重建成功（${RUNTIME}${finalDetail === undefined ? '' : `，${finalDetail}`}），总耗时 ${formatMs(totalCost)}`,
)
