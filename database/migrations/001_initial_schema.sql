CREATE TABLE tracker_source (
  source_code text PRIMARY KEY,
  label text NOT NULL UNIQUE,
  source_kind text NOT NULL CHECK (source_kind IN ('order_book', 'production', 'plan', 'inventory'))
);

INSERT INTO tracker_source (source_code, label, source_kind) VALUES
  ('casting', 'Casting data', 'production'),
  ('rolling', 'Rolling data', 'production'),
  ('finishing', 'FG / finishing data', 'production'),
  ('dispatch', 'Dispatch data', 'production'),
  ('ebtp', 'EBTP order book', 'order_book'),
  ('balanceHeat', 'Balance Heat', 'plan'),
  ('slabStock', 'Slab Stock', 'inventory'),
  ('plateStock', 'Plate Stock', 'inventory');

CREATE TABLE ingestion_run (
  run_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  status text NOT NULL CHECK (status IN ('running', 'validated', 'active', 'failed')),
  initiated_by text,
  error_summary text
);

CREATE TABLE source_snapshot (
  snapshot_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_code text NOT NULL REFERENCES tracker_source(source_code),
  run_id bigint NOT NULL REFERENCES ingestion_run(run_id),
  imported_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('loading', 'validated', 'active', 'superseded', 'failed')),
  source_filename text,
  source_sheet text,
  content_sha256 char(64),
  parser_version text NOT NULL,
  schema_version text NOT NULL,
  headers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(headers) = 'array'),
  source_row_count bigint NOT NULL DEFAULT 0 CHECK (source_row_count >= 0),
  accepted_record_count bigint NOT NULL DEFAULT 0 CHECK (accepted_record_count >= 0),
  rejected_row_count bigint NOT NULL DEFAULT 0 CHECK (rejected_row_count >= 0),
  UNIQUE (snapshot_id, source_code),
  UNIQUE (source_code, content_sha256, parser_version, schema_version)
);

CREATE TABLE active_source_snapshot (
  source_code text PRIMARY KEY,
  snapshot_id bigint NOT NULL,
  FOREIGN KEY (snapshot_id, source_code)
    REFERENCES source_snapshot(snapshot_id, source_code)
);

CREATE TABLE source_row (
  source_row_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id bigint NOT NULL REFERENCES source_snapshot(snapshot_id),
  source_row_number integer NOT NULL CHECK (source_row_number > 0),
  raw_cells jsonb NOT NULL CHECK (jsonb_typeof(raw_cells) = 'array'),
  UNIQUE (snapshot_id, source_row_number)
);

CREATE TABLE source_reject (
  source_reject_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id bigint NOT NULL REFERENCES source_snapshot(snapshot_id),
  source_row_number integer NOT NULL CHECK (source_row_number > 0),
  raw_cells jsonb NOT NULL CHECK (jsonb_typeof(raw_cells) = 'array'),
  reason text NOT NULL,
  UNIQUE (snapshot_id, source_row_number)
);

CREATE TABLE order_line (
  order_line_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  so_key text NOT NULL,
  line_item_key text NOT NULL,
  so_display text NOT NULL,
  line_item_display text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (so_key, line_item_key)
);

CREATE TABLE order_book_record (
  order_book_record_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_row_id bigint NOT NULL UNIQUE REFERENCES source_row(source_row_id),
  order_line_id bigint NOT NULL REFERENCES order_line(order_line_id),
  so_date date,
  customer text,
  internal_grade text,
  external_grade text,
  thickness_mm numeric(12,3),
  width_mm numeric(12,3),
  length_mm numeric(12,3),
  piece_weight numeric(18,6),
  piece_weight_uom text,
  commercial_qty_uom text,
  order_qty numeric(18,6),
  billed numeric(18,6),
  balance_to_bill numeric(18,6),
  delivered numeric(18,6),
  balance_to_deliver numeric(18,6),
  fg_ur_stock numeric(18,6),
  plate_stock_balance numeric(18,6),
  btr numeric(18,6),
  slab_stock_balance numeric(18,6),
  no_plan numeric(18,6),
  btc numeric(18,6),
  issued numeric(18,6),
  btp numeric(18,6),
  current_status text,
  payment_status text,
  first_production_date date,
  first_dispatch_date date,
  last_dispatch_date date,
  remarks text,
  mode text,
  customer_type text,
  supply_condition text,
  inspection_by text
);

CREATE TABLE production_record (
  production_record_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_row_id bigint NOT NULL REFERENCES source_row(source_row_id),
  record_ordinal smallint NOT NULL DEFAULT 1 CHECK (record_ordinal > 0),
  source_code text NOT NULL REFERENCES tracker_source(source_code),
  order_line_id bigint REFERENCES order_line(order_line_id),
  event_date date,
  weight numeric(18,6),
  weight_uom text,
  thickness_mm numeric(12,3),
  width_mm numeric(12,3),
  length_mm numeric(12,3),
  internal_grade text,
  external_grade text,
  customer text,
  slab_id text,
  slab_id_key text,
  heat_id text,
  heat_id_key text,
  batch text,
  batch_key text,
  UNIQUE (source_row_id, record_ordinal),
  CHECK (source_code IN ('casting', 'rolling', 'finishing', 'dispatch'))
);

CREATE TABLE casting_detail (
  production_record_id bigint PRIMARY KEY REFERENCES production_record(production_record_id),
  mid text,
  route text,
  charging text,
  sloc text,
  shift text,
  sequence_no text,
  hold_reason text
);

CREATE TABLE rolling_detail (
  production_record_id bigint PRIMARY KEY REFERENCES production_record(production_record_id),
  rolling_status text,
  yield_pct numeric(8,4),
  ut_level text,
  edge_condition text,
  rake_point text
);

CREATE TABLE finishing_detail (
  production_record_id bigint PRIMARY KEY REFERENCES production_record(production_record_id),
  material_document text,
  movement_type text,
  from_sloc text,
  to_sloc text,
  ut_status text,
  quality_remark text
);

CREATE TABLE dispatch_detail (
  production_record_id bigint PRIMARY KEY REFERENCES production_record(production_record_id),
  bill_no text,
  vehicle_no text,
  transporter text,
  sold_to text,
  ship_to text,
  ship_to_city text,
  quality text,
  shipment_mode text
);

CREATE TABLE balance_heat_record (
  balance_heat_record_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_row_id bigint NOT NULL REFERENCES source_row(source_row_id),
  record_ordinal smallint NOT NULL DEFAULT 1 CHECK (record_ordinal > 0),
  order_line_id bigint NOT NULL REFERENCES order_line(order_line_id),
  slab_sales_document_number text,
  campaign_plan_number text,
  serial_number text,
  casting_status text,
  thickness_mm numeric(12,3),
  width_mm numeric(12,3),
  slab_length_mm numeric(12,3),
  balance_plate_qty numeric(18,6),
  balance_plate_qty_uom text,
  casting_grade text,
  UNIQUE (source_row_id, record_ordinal)
);

CREATE TABLE stock_record (
  stock_record_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_row_id bigint NOT NULL UNIQUE REFERENCES source_row(source_row_id),
  stock_kind text NOT NULL CHECK (stock_kind IN ('slab', 'plate')),
  stock_identifier text NOT NULL,
  stock_identifier_key text NOT NULL,
  order_line_id bigint REFERENCES order_line(order_line_id),
  stock_qty numeric(18,6),
  stock_qty_uom text,
  weight numeric(18,6),
  weight_uom text,
  thickness_mm numeric(12,3),
  width_mm numeric(12,3),
  length_mm numeric(12,3),
  grade text,
  external_grade text,
  customer text,
  record_date date
);

CREATE TABLE slab_stock_detail (
  stock_record_id bigint PRIMARY KEY REFERENCES stock_record(stock_record_id),
  heat_id text,
  sloc text,
  stock_location text,
  aging text,
  aging_days numeric(12,3),
  stock_status text,
  rollability text,
  order_type text,
  supply_condition text
);

CREATE TABLE plate_stock_detail (
  stock_record_id bigint PRIMARY KEY REFERENCES stock_record(stock_record_id),
  storage_bin text,
  crane_area text,
  area text,
  sloc text,
  aging text,
  aging_days numeric(12,3),
  stock_status text,
  quality_remark text,
  edge_condition text,
  supply_condition text,
  inspection_by text,
  fg_creation_date date
);

CREATE INDEX source_snapshot_source_date_idx
  ON source_snapshot (source_code, imported_at DESC);
CREATE INDEX source_row_snapshot_idx ON source_row (snapshot_id, source_row_number);
CREATE INDEX source_reject_snapshot_idx ON source_reject (snapshot_id, source_row_number);
CREATE INDEX order_book_order_idx ON order_book_record (order_line_id, source_row_id);
CREATE INDEX production_order_date_idx
  ON production_record (order_line_id, event_date, source_code);
CREATE INDEX production_slab_key_idx ON production_record (slab_id_key)
  WHERE slab_id_key IS NOT NULL;
CREATE INDEX production_batch_key_idx ON production_record (batch_key)
  WHERE batch_key IS NOT NULL;
CREATE INDEX production_heat_prefix_idx
  ON production_record (heat_id_key text_pattern_ops)
  WHERE heat_id_key IS NOT NULL;
CREATE INDEX stock_kind_identifier_idx ON stock_record (stock_kind, stock_identifier_key);
CREATE INDEX stock_order_idx ON stock_record (order_line_id)
  WHERE order_line_id IS NOT NULL;
CREATE INDEX balance_heat_order_idx ON balance_heat_record (order_line_id);