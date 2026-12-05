import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { signOut } from "@/auth";
import { getSession } from "@/lib/session";

export default function Home() {
  return (
    <main>
      <Suspense fallback={<p className="muted">Carregando…</p>}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

async function Dashboard() {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");

  return (
    <>
      <h1>Olá!</h1>
      <p className="muted">Você entrou como {session.user.email}.</p>
      <div className="card">
        <p>
          Aqui vai aparecer a posição do dia da sua carteira na XP, os insights e as oportunidades
          de compra. Essa parte chega nas próximas fases.
        </p>
        <p>
          <Link href="/admin">Administração: carregar dados e enviar o e-mail →</Link>
        </p>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/entrar" });
          }}
        >
          <button type="submit">Sair</button>
        </form>
      </div>
    </>
  );
}
