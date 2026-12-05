import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "B3 Daily Insights",
  description: "Posição diária e insights da carteira",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
