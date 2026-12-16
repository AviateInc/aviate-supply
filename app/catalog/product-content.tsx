import Image from "next/image";
import { availabilityLabels, quantityRule, type Product } from "@/lib/products";
import ProductArt from "../product-art";

export function ProductVisual({
    product,
    decorative = false,
}: {
    product: Product;
    decorative?: boolean;
}) {
    return product.details?.imageUrl ? (
        <Image
            className="supplier-product-image"
            src={product.details.imageUrl}
            alt={decorative ? "" : product.name}
            width={480}
            height={360}
            unoptimized
            referrerPolicy="no-referrer"
        />
    ) : (
        <ProductArt kind={product.art} color={product.color} />
    );
}

const catalogTime = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    dateStyle: "medium",
});

export function ProductFacts({
    product,
    demo,
}: {
    product: Product;
    demo: boolean;
}) {
    const details = product.details;
    return (
        <>
            <dl className="shopping-facts">
                <div>
                    <dt>SKU</dt>
                    <dd>{product.sku}</dd>
                </div>
                {product.partNumber && (
                    <div>
                        <dt>Part number</dt>
                        <dd>{product.partNumber}</dd>
                    </div>
                )}
                <div>
                    <dt>Order unit</dt>
                    <dd>
                        {product.unit}
                        {product.packSize &&
                            ` · ${product.packSize} per ${product.unit}`}
                    </dd>
                </div>
                {product.minimumOrder || product.orderMultiple ? (
                    <div>
                        <dt>Order quantity</dt>
                        <dd>{quantityRule(product)}</dd>
                    </div>
                ) : null}
                {!demo && (
                    <div>
                        <dt>Supplier availability</dt>
                        <dd>
                            {product.availability
                                ? availabilityLabels[product.availability]
                                : "Awaiting supplier confirmation"}
                            {details?.availabilityUpdatedAt
                                ? ` · ${catalogTime.format(new Date(details.availabilityUpdatedAt))} PT`
                                : ""}
                        </dd>
                    </div>
                )}
                {details?.leadTime && (
                    <div>
                        <dt>Estimated supplier lead time</dt>
                        <dd>{details.leadTime}</dd>
                    </div>
                )}
                {details?.shippingRestrictions && (
                    <div>
                        <dt>Shipping restrictions</dt>
                        <dd>{details.shippingRestrictions}</dd>
                    </div>
                )}
                {!demo && (
                    <div>
                        <dt>Price as of</dt>
                        <dd>
                            {product.priceUpdatedAt
                                ? `${catalogTime.format(new Date(product.priceUpdatedAt))} PT`
                                : "Date unavailable"}
                        </dd>
                    </div>
                )}
            </dl>
            {details?.specifications &&
                Object.keys(details.specifications).length > 0 && (
                    <section>
                        <h2>Specifications</h2>
                        <dl className="shopping-facts">
                            {Object.entries(details.specifications).map(
                                ([name, value]) => (
                                    <div key={name}>
                                        <dt>{name}</dt>
                                        <dd>{value}</dd>
                                    </div>
                                ),
                            )}
                        </dl>
                    </section>
                )}
            {details?.documents && details.documents.length > 0 && (
                <section>
                    <h2>Product documents</h2>
                    <ul className="shopping-list">
                        {details.documents.map(({ name, url }, i) => (
                            <li key={i}>
                                <a href={url} rel="noreferrer">
                                    {name}
                                </a>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {details?.certifications && details.certifications.length > 0 && (
                <section>
                    <h2>Certifications</h2>
                    <ul className="shopping-list">
                        {details.certifications.map((value, i) => (
                            <li key={i}>{value}</li>
                        ))}
                    </ul>
                </section>
            )}
        </>
    );
}
