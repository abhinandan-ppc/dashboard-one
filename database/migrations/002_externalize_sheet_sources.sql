ALTER TABLE tracker_source
  DROP CONSTRAINT tracker_source_source_kind_check;

ALTER TABLE tracker_source
  ADD CONSTRAINT tracker_source_source_kind_check
  CHECK (source_kind IN ('order_book', 'production', 'plan', 'inventory', 'external_sheet'));

UPDATE tracker_source
SET source_kind = 'external_sheet'
WHERE source_code IN ('ebtp', 'balanceHeat', 'slabStock', 'plateStock');

ALTER TABLE tracker_source
  DROP CONSTRAINT tracker_source_source_kind_check;

ALTER TABLE tracker_source
  ADD CONSTRAINT tracker_source_source_kind_check
  CHECK (source_kind IN ('production', 'external_sheet'));

CREATE INDEX tracker_source_source_kind_idx
  ON tracker_source (source_kind, source_code);