-- ============================================================================
-- 0010_timer_and_settings.sql · 阶段 5 番茄钟与设置（作者 P1q，2026-12-13）
--
-- timer_daily_focus：按本地日期记录「今日累计专注毫秒」。检查点写**绝对毫秒**
--   （当日累计 = 已落库 + 本阶段已运行），UNIQUE(day) + 覆盖式 upsert 保证同一时刻
--   重复落库不会重复累加。
-- app_settings：单行设置（id=1），focus/rest 分钟与声音/动画开关；迁移内初始化默认行。
--
-- 本迁移不改 0001–0009。
-- ============================================================================

CREATE TABLE IF NOT EXISTS timer_daily_focus (
  day      TEXT PRIMARY KEY NOT NULL,
  focus_ms INTEGER NOT NULL CHECK (focus_ms >= 0)
);

CREATE TABLE IF NOT EXISTS app_settings (
  id                INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  focus_min         INTEGER NOT NULL DEFAULT 25 CHECK (focus_min BETWEEN 1 AND 180),
  rest_min          INTEGER NOT NULL DEFAULT 5 CHECK (rest_min BETWEEN 1 AND 60),
  sound_enabled     INTEGER NOT NULL DEFAULT 1 CHECK (sound_enabled IN (0, 1)),
  animation_enabled INTEGER NOT NULL DEFAULT 1 CHECK (animation_enabled IN (0, 1))
);

INSERT OR IGNORE INTO app_settings (id) VALUES (1);
