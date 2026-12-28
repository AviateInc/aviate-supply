CREATE TABLE staples_test_confirmations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES staples_test_purchase_orders(order_id),
    payload_id text NOT NULL UNIQUE,
    confirmation_id text NOT NULL,
    document_hash text NOT NULL,
    notice_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (order_id, confirmation_id)
);

CREATE TABLE staples_test_confirmation_items (
    confirmation_id uuid NOT NULL REFERENCES staples_test_confirmations(id),
    order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id),
    confirmed_quantity integer NOT NULL CHECK (confirmed_quantity > 0),
    estimated_ship_at timestamptz,
    estimated_delivery_at timestamptz,
    PRIMARY KEY (confirmation_id, order_item_id)
);
