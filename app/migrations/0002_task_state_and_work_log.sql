-- ============================================================================
-- 0002_task_state_and_work_log.sql · 阶段 2 任务状态变更与执行记录（作者 P1d，2026-12-12）
--
-- 只新增表与索引，不改 0001。约定沿用 0001：
-- - 主键 id 用应用生成 UUID TEXT；日期用本地 YYYY-MM-DD；审计时间 *_at 用 UTC ISO 8601。
-- - SQL 一律绑定参数；迁移文件一经交付只读，结构调整必须新增迁移。
--
-- 语义要点：
-- - `task_change.seq` 是**全局单调递增**（所有事项共用一条序列，同事务内取
--   `COALESCE(MAX(seq), 0) + 1`）。同一事项的变更按 (effective_day, seq) 折叠排序；
--   撤销时 reverses_id 指向被撤销的那条 change。
-- - `work_log.minutes`：NULL = 用户未填；0 = 用户明确填了「零分钟」。读模型必须保留
--   这两态，不能把 NULL 归一成 0。分钟为整数，上限 1440（一天）。
-- - 实际投入按任务聚合时先 `SELECT item_id, SUM(...) ... GROUP BY item_id` 再联表，
--   避免将来与便签本/子任务联查时把多条记录重复求和。
-- ============================================================================

-- 任务状态事件（完成 / 取消 / 撤销 / 进行中）。from_state 为发生时事项的当前状态。
CREATE TABLE IF NOT EXISTS task_change (
  id            TEXT PRIMARY KEY NOT NULL,
  item_id       TEXT NOT NULL REFERENCES item (id),
  effective_day TEXT NOT NULL CHECK (effective_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  recorded_at   TEXT NOT NULL,
  seq           INTEGER NOT NULL UNIQUE CHECK (seq >= 1),
  from_state    TEXT NOT NULL CHECK (from_state IN ('pending', 'in_progress', 'done', 'cancelled')),
  to_state      TEXT NOT NULL CHECK (to_state IN ('pending', 'in_progress', 'done', 'cancelled')),
  reason        TEXT,
  reverses_id   TEXT REFERENCES task_change (id),

  -- 状态事件必须真的改变状态；同状态的“变更”是非法数据（服务层返回 INVALID_INPUT）。
  CHECK (from_state <> to_state)
);

-- 按事项折叠「某日及以前最后一条变更」用：item_id 定位 + effective_day, seq 排序。
CREATE INDEX IF NOT EXISTS idx_task_change_item_day_seq
  ON task_change (item_id, effective_day, seq);

-- 每次实际投入独立成行；成果/困难/下一步可空串，minutes 可空。
CREATE TABLE IF NOT EXISTS work_log (
  id         TEXT PRIMARY KEY NOT NULL,
  item_id    TEXT NOT NULL REFERENCES item (id),
  work_day   TEXT NOT NULL CHECK (work_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  minutes    INTEGER CHECK (minutes IS NULL OR (minutes >= 0 AND minutes <= 1440)),
  activity   TEXT NOT NULL DEFAULT '',
  outcome    TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT '',
  next_step  TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 按事项 + 发生日读取（详情面板升序、投入汇总）。
CREATE INDEX IF NOT EXISTS idx_work_log_item_day
  ON work_log (item_id, work_day);
