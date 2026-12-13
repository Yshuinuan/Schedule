-- ============================================================================
-- 0012_event_note.sql · 阶段验收修复 C：日程联建便签（R23）
--
-- event_note 只是「固定日程 ↔ 事项」的关联表：
--   - `item_id` 唯一索引：一个便签只能挂一个日程（R23 的联建关系是 1:1）；
--   - **不级联删除事项**：删除日程时只删除关联行（外键 ON DELETE CASCADE 只作用于
--     event_note 自身），item 永远保留（R23：删日程不删便签）。之所以保留外键级联，
--     是因为 foreign_keys=ON 下若不清理关联行，删除被引用的 fixed_event 会被直接阻止；
--     本迁移不做任何向 item 方向的级联删除。
-- 本迁移不改 0001–0011。
-- ============================================================================

CREATE TABLE IF NOT EXISTS event_note (
  event_id   TEXT NOT NULL REFERENCES fixed_event (id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL REFERENCES item (id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_id, item_id)
);

-- 一个便签只能挂一个日程。
CREATE UNIQUE INDEX IF NOT EXISTS ux_event_note_item_id ON event_note (item_id);
