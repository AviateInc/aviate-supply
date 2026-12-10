CREATE TABLE account_carts (
    user_id uuid NOT NULL REFERENCES app_users(id),
    catalog_mode text NOT NULL CHECK (catalog_mode IN ('demo','live')),
    revision integer NOT NULL DEFAULT 0 CHECK (revision>=0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,catalog_mode)
);
CREATE TABLE account_cart_items (
    user_id uuid NOT NULL,
    catalog_mode text NOT NULL,
    product_id text NOT NULL,
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
    PRIMARY KEY(user_id,catalog_mode,product_id),
    FOREIGN KEY(user_id,catalog_mode) REFERENCES account_carts(user_id,catalog_mode)
);
CREATE TABLE account_cart_merges (
    user_id uuid NOT NULL,
    catalog_mode text NOT NULL,
    merge_id uuid NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,catalog_mode,merge_id),
    FOREIGN KEY(user_id,catalog_mode) REFERENCES account_carts(user_id,catalog_mode)
);
