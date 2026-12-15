import type { SandboxPackage } from "@/lib/sandbox-packages";

const date = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "America/Los_Angeles",
});

export default function SandboxPackageDetails({
    parcel,
    children,
}: {
    parcel: SandboxPackage;
    children?: React.ReactNode;
}) {
    return (
        <article className="notice">
            <h3>
                {parcel.carrier} {parcel.tracking_number}
            </h3>
            <p>
                {parcel.delivered_at ? "Delivered " : "Shipped "}
                <time dateTime={parcel.delivered_at ?? parcel.shipped_at}>
                    {date.format(
                        new Date(parcel.delivered_at ?? parcel.shipped_at),
                    )}{" "}
                    PT
                </time>
            </p>
            <ul>
                {parcel.items.map((item) => (
                    <li key={item.order_item_id}>
                        {item.description_snapshot} · {item.sku_snapshot} ·{" "}
                        {item.quantity} {item.uom_snapshot}
                    </li>
                ))}
            </ul>
            {children}
        </article>
    );
}
