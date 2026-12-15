import AccountFrame from "../../account-frame";

export const metadata = { robots: { index: false, follow: false } };

export default function OrdersLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return <AccountFrame>{children}</AccountFrame>;
}
