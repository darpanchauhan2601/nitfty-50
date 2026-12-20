-- Trading Journal: one generic table for every record type (trade, account, strategy, ...).
CREATE TABLE IF NOT EXISTS tj_records (
  type        TEXT        NOT NULL,
  id          TEXT        NOT NULL,
  data        JSONB       NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ NULL,
  PRIMARY KEY (type, id)
);
CREATE INDEX IF NOT EXISTS tj_records_live ON tj_records (type) WHERE deleted_at IS NULL;

-- Chart screenshots for trades (data URLs: "data:image/jpeg;base64,..."). Safe to run again.
ALTER TABLE tj_records
  ADD COLUMN IF NOT EXISTS start_trade_image TEXT NULL,
  ADD COLUMN IF NOT EXISTS end_trade_image   TEXT NULL;
