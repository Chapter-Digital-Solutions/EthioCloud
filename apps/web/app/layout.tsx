import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Navbar } from "../components/Navbar";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "EthioCloud — The Cloud Platform Built for Africa",
  description: "Deploy, scale, and manage your applications with EthioCloud.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} font-sans`}>
      <body className="bg-slate-50 text-slate-900 antialiased min-h-screen flex flex-col selection:bg-purple-100 selection:text-purple-900">
        <Navbar />
        <main className="flex-1 flex flex-col mt-16 relative">
          {children}
        </main>
      </body>
    </html>
  );
}
