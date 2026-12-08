import { getCatalog } from "@/lib/catalog";
import Storefront from "./storefront";

export const dynamic = "force-dynamic";
export default async function Page() {
    const catalog = await getCatalog();
    return <Storefront products={catalog.products} mode={catalog.mode} />;
}
