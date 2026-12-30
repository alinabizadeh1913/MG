import type { Metadata } from "next";
import appPackage from "../../package.json";
import "../styles/globals.css";
import AppShell from "@/components/AppShell";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";

// sql.js uses WebAssembly for the local AI SQLite database. Permit WebAssembly
// compilation explicitly without enabling general JavaScript eval in production.
const contentSecurityPolicy = process.env.NODE_ENV === "development"
  ? "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://localhost:3000 ws://127.0.0.1:3000; worker-src 'self' blob:; media-src 'self' blob: data: margyn-audio:; form-action 'self'; frame-src 'none'"
  : "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; media-src 'self' blob: data: margyn-audio:; form-action 'self'; frame-src 'none'";

export const metadata: Metadata = {
  title: "MARGYN",
  description: "A second mind for the page. Open a PDF. Learn with AI. Stay on the page.",
  applicationName: "MARGYN",
  other: { version: appPackage.version },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta httpEquiv="Content-Security-Policy" content={contentSecurityPolicy} />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="antialiased bg-nm-deep text-nm-text overflow-hidden select-none">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
