ALTER TABLE products
    ADD COLUMN subcategory text NOT NULL DEFAULT '',
    ADD COLUMN part_number text,
    ADD COLUMN availability text CHECK (availability IN ('in-stock', 'out-of-stock', 'backorder')),
    ADD COLUMN contract_only boolean NOT NULL DEFAULT false,
    ADD COLUMN pack_size integer CHECK (pack_size > 0),
    ADD COLUMN minimum_order integer NOT NULL DEFAULT 1 CHECK (minimum_order BETWEEN 1 AND 999),
    ADD COLUMN order_multiple integer NOT NULL DEFAULT 1 CHECK (order_multiple BETWEEN 1 AND 999),
    ADD COLUMN price_updated_at timestamptz,
    ADD COLUMN variant_group text,
    ADD COLUMN shopping_details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(shopping_details) = 'object');

CREATE INDEX products_active_taxonomy ON products(category, subcategory, name, id) WHERE active;
CREATE INDEX products_active_brand ON products(brand, name, id) WHERE active;
CREATE INDEX products_active_supplier_name ON products(supplier, name, id) WHERE active;
CREATE INDEX products_active_availability ON products(availability, name, id) WHERE active AND availability IS NOT NULL;
CREATE INDEX products_active_part_prefix ON products(lower(part_number) text_pattern_ops) WHERE active;
CREATE INDEX products_active_variants ON products(variant_group, name, id) WHERE active AND variant_group IS NOT NULL;

