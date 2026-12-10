import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "RelayCode",
  description:
    "Five agents, human approval at every gate — the RelayCode request approval portal.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
