export const ordersPath = "/account/orders";

export const orderDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "America/Los_Angeles",
});

export const orderStatusLabels: Record<string, string> = {
    pending_approval: "Pending approval",
    accepted: "Accepted",
    fulfillment_pending: "Placed",
    cancelled: "Cancelled",
};
