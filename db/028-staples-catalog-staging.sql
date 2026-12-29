CREATE SCHEMA staples_catalog_private;
REVOKE ALL ON SCHEMA staples_catalog_private FROM PUBLIC;

CREATE TABLE staples_catalog_private.import_batches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    file_sha256 text NOT NULL UNIQUE CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
    file_name text NOT NULL,
    sheet_name text NOT NULL,
    effective_on date NOT NULL,
    summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object'),
    staged_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staples_catalog_private.exhibit_rows (
    batch_id uuid NOT NULL REFERENCES staples_catalog_private.import_batches(id),
    source_row integer NOT NULL CHECK (source_row > 0),
    sku text NOT NULL,
    action text NOT NULL CHECK (action IN ('add', 'change', 'no_change', 'delete', 'no_price')),
    order_uom text NOT NULL,
    pack_quantity integer NOT NULL CHECK (pack_quantity > 0),
    unspsc text NOT NULL CHECK (unspsc ~ '^[0-9]{8}$'),
    partner_list_price numeric CHECK (partner_list_price >= 0),
    partner_cost numeric CHECK (partner_cost >= 0),
    duplicate_sku boolean NOT NULL,
    source_fields jsonb NOT NULL CHECK (jsonb_typeof(source_fields) = 'object'),
    PRIMARY KEY (batch_id, source_row)
);

CREATE INDEX staples_exhibit_sku ON staples_catalog_private.exhibit_rows(batch_id, sku);
