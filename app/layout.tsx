import type { Metadata } from "next";
import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/manrope/wght.css";
import "./globals.css";
import "./interaction.css";
import "./bill-upload.css";

export const metadata: Metadata = {
  title: "Bay53 / Billing Desk",
  description: "Manage quotations, invoices, purchases, and GST from one billing workspace.",
  icons: { icon: "/bay53.svg" },
  other: { "page-type": "software", "site-kind": "software" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return <html lang="en-IN" data-type="software"><body>{children}</body></html>;
}
