@echo off
rem ============================================================================
rem dev.cmd - 在 app/ 目录下启动 electron-vite 开发模式
rem
rem 用途：先清除 ELECTRON_RUN_AS_NODE 环境变量，再启动 Electron。
rem 背景：部分 Electron 工具的内嵌终端（例如 DSH 会话）会预置
rem       ELECTRON_RUN_AS_NODE=1，使 electron.exe 以 Node 模式运行，
rem       并报 "Cannot read properties of undefined (reading
rem       'requestSingleInstanceLock')"。本脚本在启动前清空该变量。
rem 用法：dev.cmd              等价于 npm run dev
rem       dev.cmd --inspect    其余参数原样透传给 electron-vite dev
rem 注意：使用真实 userData（%APPDATA%\日程记录），不要在开发库里写测试数据。
rem ============================================================================
set "ELECTRON_RUN_AS_NODE="
cd /d "%~dp0"
call npm run dev %*
