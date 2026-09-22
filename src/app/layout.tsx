import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "FlowFRU — job search, actually organized",
  description:
    "Find roles that match your CV, tailor it for each one, and track every application in one place.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="font-sans">
      <body className="bg-bg font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
