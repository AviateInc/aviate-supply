CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE INDEX products_active_price_search ON products USING gist (price_cents, search_document, supplier)
WHERE active;
