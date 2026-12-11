-- ============================================================================
-- 0003_series_skip.sql · 阶段 2 子波 7 重复任务「跳过这一次」（作者 P1f，2026-12-12）
--
-- 只新增 series_skip：记录「某条重复规则在某一天被用户删除（跳过）」的屏蔽键。
-- 物化器看到屏蔽键就不再生成该 (series_id, origin_day) 的实例。
--
-- 0001 已具备本功能所需的结构，本迁移不重复创建：
-- - series 表（id/kind/start_day/until_day/frequency/interval_n/weekdays/template_json/version）；
-- - item.series_id 外键、item.origin_day、UNIQUE(series_id, origin_day)、
--   CHECK (kind = 'repeat' OR series_id IS NULL)。
-- 主键 (series_id, origin_day) 同时充当「按本查屏蔽键」的索引。
-- ============================================================================

CREATE TABLE IF NOT EXISTS series_skip (
  series_id  TEXT NOT NULL REFERENCES series (id),
  origin_day TEXT NOT NULL CHECK (origin_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at TEXT NOT NULL,
  PRIMARY KEY (series_id, origin_day)
);
