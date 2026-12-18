CREATE TABLE staples_test_purchase_orders (
    order_id uuid PRIMARY KEY REFERENCES sandbox_order_details(order_id),
    payload_id uuid NOT NULL UNIQUE,
    status text NOT NULL CHECK (status IN ('sending', 'received', 'needs_review')),
    lines jsonb NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staples_test_shipments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES staples_test_purchase_orders(order_id),
    payload_id text NOT NULL UNIQUE,
    shipment_id text NOT NULL,
    notice_hash text NOT NULL,
    carrier text NOT NULL,
    tracking_number text NOT NULL,
    shipped_at timestamptz NOT NULL,
    UNIQUE (order_id, shipment_id)
);

CREATE UNIQUE INDEX staples_test_tracking ON staples_test_shipments
    (order_id, lower(carrier), upper(tracking_number));

CREATE TABLE staples_test_shipment_items (
    shipment_id uuid NOT NULL REFERENCES staples_test_shipments(id),
    order_item_id uuid NOT NULL REFERENCES order_items(id),
    quantity integer NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (shipment_id, order_item_id)
);
