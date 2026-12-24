-- 课次沿用固定日程的时间、版本和关联便签。普通日程没有教学周。
ALTER TABLE fixed_event ADD COLUMN course_week INTEGER CHECK (course_week BETWEEN 1 AND 53);
ALTER TABLE fixed_event ADD COLUMN course_teacher TEXT NOT NULL DEFAULT '';
ALTER TABLE fixed_event ADD COLUMN course_location TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_course_slot ON fixed_event(event_day, start_local, end_local, title)
  WHERE course_week IS NOT NULL AND cancelled = 0;
