-- ============================================================================
-- 0005_plan_block.sql · 阶段 3 波 2 弹性时间块（作者 P1k，2026-12-13）
--
-- 只新增 plan_block 表与两个区间/归属索引，不改 0001–0004。
--
-- 语义：
-- - 一个任务（仅 task / child / repeat，应用层校验）可在日历上安排多段可执行时间；
-- - start_local / end_local 为本地 'YYYY-MM-DDTHH:mm'，半开区间 [start, end)，
--   CHECK 保证 end_local > start_local，允许跨午夜（end 可落在次日）；
-- - 块只改「计划时间」，不动 item 的 title/status/archived/version（R04）；
-- - 重叠 = 实际时间交集为正长度（端点相接不算），冲突不阻止保存。
-- ============================================================================

CREATE TABLE IF NOT EXISTS plan_block (
  id          TEXT PRIMARY KEY NOT NULL,
  item_id     TEXT NOT NULL REFERENCES item (id),
  start_local TEXT NOT NULL,
  end_local   TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  CHECK (end_local > start_local)
);

-- 日历按时间交集批量读取；按任务的区间查询（同任务多段/未来冲突提示）。
CREATE INDEX IF NOT EXISTS idx_plan_block_start_end ON plan_block (start_local, end_local);
CREATE INDEX IF NOT EXISTS idx_plan_block_item ON plan_block (item_id, start_local);
