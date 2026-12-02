// Root layout: wraps every page with the crisp Light Mode HTML shell, PWA metadata, and Service Worker registration.
import "./globals.css";
import "./workspace.css";
import type { Metadata, Viewport } from "next";
import ServiceWorkerRegister from "@/components/ui/ServiceWorkerRegister";

export const metadata: Metadata = {
  title: "LabelLens | AI Food Label Intelligence & Legal Compliance (India Edition)",
  description:
    "Automated FSSAI & Legal Metrology packaging compliance and plain-language consumer nutrition intelligence.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "LabelLens",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#059669",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{__html:"try{document.documentElement.classList.toggle('dark',localStorage.getItem('labellens-theme')==='dark')}catch(e){}"}} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Tenor+Sans&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-full flex flex-col font-sans bg-slate-50 text-slate-900 antialiased selection:bg-emerald-100 selection:text-emerald-950">
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
