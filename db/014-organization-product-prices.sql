CREATE TABLE organization_product_prices (
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    product_id text NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
    PRIMARY KEY (organization_id, product_id)
);

CREATE INDEX organization_product_prices_order
    ON organization_product_prices (organization_id, unit_price_cents, product_id);
