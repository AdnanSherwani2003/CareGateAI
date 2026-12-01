import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CareGate | Development foundation",
  description: "A synthetic-data voice receptionist portfolio prototype.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
