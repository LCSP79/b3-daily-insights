import Link from "next/link";
import { signOut } from "@/auth";

const LINKS = [
  { href: "/", label: "Painel" },
  { href: "/projecao", label: "Projeção" },
  { href: "/oportunidades", label: "Oportunidades" },
  { href: "/admin", label: "Administração" },
] as const;

export function Nav({ current }: { current: string }) {
  return (
    <nav className="top" aria-label="Principal">
      <span className="brand">B3 Daily Insights</span>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
      <form
        action={async () => {
          "use server";
          await signOut({ redirectTo: "/entrar" });
        }}
      >
        <button type="submit">Sair</button>
      </form>
    </nav>
  );
}
