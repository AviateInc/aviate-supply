CREATE TABLE sandbox_fulfillment_packages (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL,
    supplier text NOT NULL,
    request_hash text NOT NULL,
    carrier text NOT NULL,
    tracking_number text NOT NULL,
    shipped_by uuid NOT NULL REFERENCES app_users(id),
    shipped_at timestamptz NOT NULL DEFAULT now(),
    delivered_by uuid REFERENCES app_users(id),
    delivered_at timestamptz,
    FOREIGN KEY (order_id, supplier) REFERENCES sandbox_fulfillment_jobs(order_id, supplier),
    CHECK ((delivered_by IS NULL) = (delivered_at IS NULL))
);

CREATE UNIQUE INDEX sandbox_package_tracking ON sandbox_fulfillment_packages
    (order_id, supplier, lower(carrier), upper(tracking_number));

CREATE TABLE sandbox_fulfillment_package_items (
    package_id uuid NOT NULL REFERENCES sandbox_fulfillment_packages(id),
    order_item_id uuid NOT NULL REFERENCES order_items(id),
    quantity integer NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (package_id, order_item_id)
);

CREATE INDEX sandbox_package_items_by_order_item ON sandbox_fulfillment_package_items (order_item_id);
