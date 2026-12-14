CREATE INDEX products_active_name_id ON products(name, id) WHERE active;
CREATE INDEX products_active_price_id ON products(price_cents, id) WHERE active;
CREATE INDEX products_active_sku_prefix ON products(lower(sku) text_pattern_ops) WHERE active;
CREATE INDEX products_active_search ON products USING gin (
    to_tsvector('simple',name || ' ' || brand || ' ' || category || ' ' || supplier || ' ' || sku)
) WHERE active;
