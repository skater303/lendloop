import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "LendLoop — Borrow what you need. Lend what you don't.",
  description:
    "Neighborhood tool-lending board with Clerk authentication, Convex server-enforced RBAC, and HMAC-secured n8n workflow automation.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#f8f7f4] text-stone-900">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
