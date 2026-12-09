import Image from "next/image";

const logos: Record<string, { src: string; width: number; height: number }> = {
    Grainger: { src: "/suppliers/grainger.svg", width: 512, height: 122 },
    Staples: { src: "/suppliers/staples.png", width: 1110, height: 235 },
};

export default function SupplierBrand({
    name,
    prominent = false,
    showName = true,
}: {
    name: string;
    prominent?: boolean;
    showName?: boolean;
}) {
    const logo = logos[name];
    if (!logo) return <span>{name}</span>;

    return (
        <span
            className={`supplier-brand${prominent ? " supplier-brand--prominent" : ""}`}
        >
            <span className="supplier-logo" aria-hidden="true">
                <Image
                    src={logo.src}
                    width={logo.width}
                    height={logo.height}
                    alt=""
                />
            </span>

            <span className={showName ? "supplier-name" : "sr-only"}>
                {name}
            </span>
        </span>
    );
}
