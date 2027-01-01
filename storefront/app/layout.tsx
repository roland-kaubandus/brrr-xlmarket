import localFont from "next/font/local"
import JsonLdOrganization from "@/components/JsonLdOrganization"
import JsonLdWebsite from "@/components/JsonLdWebsite"
import PostHogProvider from "@/components/PostHogProvider"
import ConsentMode from "@/components/ConsentMode"
import { AdminProvider } from "@/components/admin/AdminProvider"
import AdminBar from "@/components/admin/AdminBar"
import DeployRecovery from "@/components/DeployRecovery"
import "./globals.css"

// Vendoritud fondid (next/font/local) — build EI tõmba Google'i fondiserverist (launch-päeva
// sõltuvus eemaldatud, 2026-12-26). Variable-woff2, latin + latin-ext (ET vajab š/ž latin-ext'ist).
// Failid: app/fonts/*.woff2 (git-tracked). Uuendamine: tõmba css2-st uus woff2, asenda fail.
const dmSans = localFont({
  src: [
    { path: "./fonts/dm-sans-latin.woff2", weight: "300 800", style: "normal" },
    { path: "./fonts/dm-sans-latin-ext.woff2", weight: "300 800", style: "normal" },
  ],
  display: "swap",
  variable: "--font-dm-sans",
  fallback: ["system-ui", "sans-serif"],
})

const playfair = localFont({
  src: [
    { path: "./fonts/playfair-latin.woff2", weight: "400 800", style: "normal" },
    { path: "./fonts/playfair-latin-ext.woff2", weight: "400 800", style: "normal" },
  ],
  display: "swap",
  variable: "--font-playfair",
  fallback: ["Georgia", "serif"],
})

export const metadata = {
  verification: { google: "7CAn8vXu2SXJONPYZqctcHXWLFfRulKeyXy5" },
}

// Mulish — locked as the category-module body font (2026-04-19). Vendoritud lokaalseks
// 2027-01-01 (@font-face globals.css, public/fonts/) — EI laeta enam Google Fonts CDN-ist
// (CSS-404/stiilitu risk + GDPR: Google Fonts saadab külastaja IP Google'ile).

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html className="scroll-smooth" suppressHydrationWarning>
      <head>
        <link rel="preload" href="/fonts/mulish-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body className={dmSans.variable + " " + playfair.variable + " min-h-screen flex flex-col font-[family-name:var(--font-dm-sans)] antialiased bg-off-white text-off-black"}>
        <DeployRecovery />
        <ConsentMode />
        <JsonLdOrganization />
        <JsonLdWebsite />
        <div className="noise-overlay" />
        <AdminProvider>
          <AdminBar />
          <PostHogProvider>{children}</PostHogProvider>
        </AdminProvider>
      </body>
    </html>
  )
}
