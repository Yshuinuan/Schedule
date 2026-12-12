-- ============================================================================
-- 0006_fixed_event_series_unique.sql · 阶段 3 波 3 重复日程（作者 P1l，2026-12-13）
--
-- 只给 fixed_event 追加两个索引，不改表结构（重复日程的标题/描述/全天/时刻
-- 都存 series.template_json，实例行只在物化时写入具体日期与起止时刻）。
--
-- 唯一索引保证物化幂等：同一 series 的同一 origin_day 最多一行实例；
-- 部分索引（WHERE series_id IS NOT NULL）不约束单次日程（series_id 为 NULL）。
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_fixed_event_series_origin
  ON fixed_event (series_id, origin_day)
  WHERE series_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fixed_event_series ON fixed_event (series_id);
