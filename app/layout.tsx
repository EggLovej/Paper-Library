import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./styles/globals.css";

export const metadata: Metadata = {
  applicationName: "ArXiv Sieve",
  title: "ArXiv Sieve",
  description: "A personal research desk for triaging papers.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/logo.webp",
    apple: "/logo.webp",
  },
  appleWebApp: {
    capable: true,
    title: "ArXiv Sieve",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
