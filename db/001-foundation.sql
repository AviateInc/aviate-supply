CREATE TABLE organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('customer','buyer')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE products (
 id text PRIMARY KEY, supplier text NOT NULL CHECK(supplier IN ('Grainger','Staples')),
 sku text NOT NULL, name text NOT NULL, brand text NOT NULL DEFAULT '', category text NOT NULL,
 description text NOT NULL DEFAULT '', unit text NOT NULL, uom text NOT NULL, unspsc text,
 price_cents integer CHECK(price_cents >= 0), currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 art text NOT NULL DEFAULT 'toolbox', color text NOT NULL DEFAULT '#d0dae0',
 active boolean NOT NULL DEFAULT false, source_updated_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(supplier,sku), CHECK (NOT active OR price_cents IS NOT NULL)
);
CREATE INDEX products_active_category ON products(category) WHERE active;
CREATE TABLE supplier_sync_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), supplier text NOT NULL,
 status text NOT NULL CHECK(status IN ('running','complete','failed')),
 cursor text, imported_count integer NOT NULL DEFAULT 0, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, error_code text
);
CREATE TABLE punchout_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_hash text NOT NULL UNIQUE,
 buyer_id text NOT NULL, buyer_name text NOT NULL, payload_id text NOT NULL,
 buyer_cookie text NOT NULL, return_url text NOT NULL,
 from_domain text NOT NULL, from_identity text NOT NULL, to_domain text NOT NULL, to_identity text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 launched_at timestamptz, returned_at timestamptz, UNIQUE(buyer_id,payload_id)
);
CREATE INDEX punchout_session_expiry ON punchout_sessions(expires_at);
-- These tables reserve the durable order boundary. No public order-acceptance API is enabled.
CREATE TABLE orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid REFERENCES organizations(id),
 buyer_po_number text, idempotency_key text NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('pending_approval','accepted','fulfillment_pending','cancelled')),
 subtotal_cents bigint NOT NULL CHECK(subtotal_cents>=0), currency text NOT NULL DEFAULT 'USD',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(organization_id,buyer_po_number)
);
CREATE TABLE order_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id),
 supplier text NOT NULL, sku_snapshot text NOT NULL, description_snapshot text NOT NULL,
 uom_snapshot text NOT NULL, quantity integer NOT NULL CHECK(quantity>0),
 unit_price_cents integer NOT NULL CHECK(unit_price_cents>=0)
);