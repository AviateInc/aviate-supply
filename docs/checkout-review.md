# Checkout review

Signed-in buyers can open checkout review from the cart, select saved shipping and billing addresses, and review the buying organization, line prices and subtotal. Checkout selects the saved shipping and billing defaults when available. Buyers can also use the shipping address for billing. The server reads the saved cart and verifies both addresses belong to the account. Live reviews use the same organization price overrides as the catalog and cart.

Enable `SANDBOX_ORDERS_ENABLED=true` with `CATALOG_MODE=demo` to confirm sandbox orders. Confirmation uses an encrypted, account-bound review valid for new orders for 30 minutes. The server rechecks the cart and both address revisions, product availability, each reviewed unit price and any selected organization's buyer membership. An accepted sandbox order snapshots shipping, billing and line prices, queues simulated supplier jobs and clears the reviewed saved cart in the same transaction. Billing snapshots contain address fields. Shipping snapshots also retain delivery instructions. Migration `015` adds billing snapshots, and earlier confirmed reviews still return their original order number. An earlier unconfirmed review requires a fresh billing review.

The browser keeps an unresolved confirmation token in session storage so a reload can retry a lost response without creating another order. Review again when the cart, address, buyer membership or price changes. Sandbox workspace access still uses its staff permissions. Live checkout provides an address and price review. Guest demo checkout and punchout retain their existing flows.

With Docker running, run `npm run build` followed by `npm run test:checkout`. The verification creates synthetic buyers, organizations, addresses and carts in a disposable PostgreSQL database and exercises the checkout routes with the production storefront build.

The sandbox receipt links to the purchaser's order details. The buyer can find the same order later under **Your account → Your orders**, including saved line prices and simulated supplier updates.

The order detail offers a reorder preview with historical prices, current prices and availability. Reorder matches the current catalog by supplier and SKU. Live reorder uses the original organization's pricing when the purchaser still has buyer access and public prices otherwise. Demo reorder uses sample prices. Saving adds available items to the personal cart and keeps the higher of the existing and reviewed quantities. A changed preview requires another review before saving.
