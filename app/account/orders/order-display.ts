import { orderTimeZone } from "@/lib/account-orders";

export const ordersPath = "/account/orders";

export const orderDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: orderTimeZone,
});
