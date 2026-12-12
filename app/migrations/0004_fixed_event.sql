-- ============================================================================
-- 0004_fixed_event.sql · 阶段 3 波 1 固定日程（作者 P1i，2026-12-12）
--
-- 只新增 fixed_event 单次日程表与两个日历查询索引，不改 0001–0003。
--
-- 时间边界（应用层与 DB 双重校验，CHECK 要硬）：
-- - all_day=1：start_local / end_local 必须都为 NULL（只按日期占位）；
-- - all_day=0：两者必填，本地 'YYYY-MM-DDTHH:mm'，且 end_local > start_local
--   （半开区间，不含 end_local 那一刻；跨午夜允许，end_local 可落到次日）；
-- - 非全日程的 event_day 必须等于 start_local 的前 10 位（跨午夜日程按 event_day 归属）。
--
-- series_id 为波 2 的重复日程预留（单次为 NULL）；origin_day 是生成键里的原发生日，
-- 单次日程 = event_day。
-- ============================================================================

CREATE TABLE IF NOT EXISTS fixed_event (
  id          TEXT PRIMARY KEY NOT NULL,
  series_id   TEXT REFERENCES series (id),
  origin_day  TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  event_day   TEXT NOT NULL,
  all_day     INTEGER NOT NULL CHECK (all_day IN (0, 1)),
  start_local TEXT,
  end_local   TEXT,
  cancelled   INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
  version     INTEGER NOT NULL DEFAULT 1,

  -- 非全天：起止必填且 end > start（字符串比较对定长本地时间格式等价于时间比较）。
  CHECK (all_day = 1 OR (
    start_local IS NOT NULL AND end_local IS NOT NULL AND end_local > start_local
  )),
  -- 全天：不得带时分。
  CHECK (all_day = 0 OR (start_local IS NULL AND end_local IS NULL)),
  -- 定时日程按开始日期归属；event_day 必须等于 start_local 的日期部分。
  CHECK (all_day = 1 OR substr(start_local, 1, 10) = event_day)
);

-- 日历区间按日期批量读取；时段冲突/区间检索按起止。
CREATE INDEX IF NOT EXISTS idx_fixed_event_event_day ON fixed_event (event_day);
CREATE INDEX IF NOT EXISTS idx_fixed_event_start_end ON fixed_event (start_local, end_local);
