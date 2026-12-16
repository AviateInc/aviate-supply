ALTER TABLE organization_product_prices ADD COLUMN price_updated_at timestamptz;

CREATE TABLE account_saved_products (
    user_id uuid NOT NULL REFERENCES app_users(id),
    catalog_mode text NOT NULL CHECK (catalog_mode IN ('demo', 'live')),
    product_id text NOT NULL,
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, catalog_mode, product_id)
);

CREATE TABLE account_shopping_quotes (
    id uuid PRIMARY KEY,
    series_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    user_id uuid NOT NULL REFERENCES app_users(id),
    organization_id uuid REFERENCES organizations(id),
    catalog_mode text NOT NULL CHECK (catalog_mode IN ('demo', 'live')),
    lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
    subtotal_cents bigint NOT NULL CHECK (subtotal_cents >= 0),
    note text NOT NULL DEFAULT '',
    requested_cart_revision integer NOT NULL,
    previous_id uuid REFERENCES account_shopping_quotes(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT (now() + INTERVAL '7 days'),
    UNIQUE (series_id, version)
);

CREATE INDEX account_shopping_quotes_owner ON account_shopping_quotes(user_id, catalog_mode, created_at DESC, id DESC);
