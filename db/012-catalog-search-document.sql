DROP INDEX products_active_search;

ALTER TABLE products ADD COLUMN search_document tsvector GENERATED ALWAYS AS (
    to_tsvector('simple',name || ' ' || brand || ' ' || category || ' ' || supplier || ' ' || sku)
) STORED;

CREATE INDEX products_active_search_document ON products USING gin (search_document) WHERE active;
