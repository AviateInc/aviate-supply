# Checkout review

Signed-in buyers can open checkout review from the cart, select an address from their saved address book, and review the buying organization, line prices and subtotal. The default shipping address is selected first. The server reads the saved cart and verifies the address belongs to the account. Live reviews use the same organization price overrides as the catalog and cart.

Enable `SANDBOX_ORDERS_ENABLED=true` with `CATALOG_MODE=demo` to confirm sandbox orders. Confirmation uses an encrypted, account-bound review valid for new orders for 30 minutes. The server rechecks the cart and address revisions, product availability, each reviewed unit price and any selected organization's buyer membership. An accepted sandbox order snapshots the shipping address and line prices, queues simulated supplier jobs and clears the reviewed saved cart in the same transaction. Retries of the same review return its existing order number, even after the review expires.

The browser keeps an unresolved confirmation token in session storage so a reload can retry a lost response without creating another order. Review again when the cart, address, buyer membership or price changes. Sandbox workspace access still uses its staff permissions. Live checkout provides an address and price review. Guest demo checkout and punchout retain their existing flows.

With Docker running, run `npm run build` followed by `npm run test:checkout`. The verification creates synthetic buyers, organizations, addresses and carts in a disposable PostgreSQL database and exercises the checkout routes with the production storefront build.
