-- 时间点沿用半开区间存储，但不占用计划时段。原有短日程仍是时间段。
ALTER TABLE fixed_event ADD COLUMN is_point INTEGER NOT NULL DEFAULT 0 CHECK(is_point IN (0,1));
ALTER TABLE decor_entry RENAME TO decor_entry_old;
DROP INDEX IF EXISTS idx_decor_entry_version_z_order;
CREATE TABLE IF NOT EXISTS decor_entry (
  version_id TEXT NOT NULL REFERENCES decor_version (id) ON DELETE CASCADE,
  decor_id   TEXT NOT NULL,
  asset_id   TEXT NOT NULL REFERENCES asset (id),
  x          REAL NOT NULL,
  y          REAL NOT NULL,
  w          REAL NOT NULL,
  h          REAL NOT NULL,
  z_order    INTEGER NOT NULL CHECK (z_order >= 0),

  PRIMARY KEY (version_id, decor_id),
  CHECK (w > 0 AND h > 0),
  CHECK (x < 1 AND y < 1 AND x + w > 0 AND y + h > 0)
);

CREATE INDEX IF NOT EXISTS idx_decor_entry_version_z_order
  ON decor_entry (version_id, z_order);

INSERT INTO decor_entry SELECT * FROM decor_entry_old;
DROP TABLE decor_entry_old;
