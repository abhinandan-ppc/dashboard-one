BEGIN;

DROP INDEX IF EXISTS tracker_source_source_kind_idx;

ALTER TABLE tracker_source
  DROP CONSTRAINT tracker_source_source_kind_check;

ALTER TABLE tracker_source
  ADD CONSTRAINT tracker_source_source_kind_check
  CHECK (source_kind IN ('order_book', 'production', 'plan', 'inventory', 'external_sheet'));

UPDATE tracker_source
SET source_kind = CASE source_code
  WHEN 'ebtp' THEN 'order_book'
  WHEN 'balanceHeat' THEN 'plan'
  WHEN 'slabStock' THEN 'inventory'
  WHEN 'plateStock' THEN 'inventory'
  ELSE source_kind
END
WHERE source_code IN ('ebtp', 'balanceHeat', 'slabStock', 'plateStock');

ALTER TABLE tracker_source
  DROP CONSTRAINT tracker_source_source_kind_check;

ALTER TABLE tracker_source
  ADD CONSTRAINT tracker_source_source_kind_check
  CHECK (source_kind IN ('order_book', 'production', 'plan', 'inventory'));

COMMIT;