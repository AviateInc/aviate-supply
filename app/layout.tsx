import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
    title: "Aviate Supply | Equipped for what comes next",
    description:
        "Workplace, facility and industrial essentials. A separate Aviate Supply storefront and procurement platform.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="en" suppressHydrationWarning>
            <head>
                <script
                    dangerouslySetInnerHTML={{
                        __html: `(function(){var saved;try{saved=localStorage.getItem('aviate-supply-theme')}catch(e){}document.documentElement.dataset.theme=saved==='light'||saved==='dark'?saved:window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'})()`,
                    }}
                />
            </head>

            <body>
                <a className="skip-link" href="#main">
                    Skip to content
                </a>
                {children}
            </body>
        </html>
    );
}
