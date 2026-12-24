-- 精确到分钟的本地截止时刻，旧任务继续按全天提醒。
ALTER TABLE item ADD COLUMN due_time TEXT
  CHECK (due_time IS NULL OR (due_day IS NOT NULL AND
    due_time GLOB '[0-2][0-9]:[0-5][0-9]' AND due_time < '24:00'));
