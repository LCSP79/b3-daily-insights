import { Suspense } from "react";
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { getSession } from "@/lib/session";

const errorMessages: Record<string, string> = {
  AccessDenied: "Esse e-mail não tem acesso. Use o e-mail cadastrado.",
  Verification: "O link expirou ou já foi usado. Peça um novo abaixo.",
};

export default function SignInPage({ searchParams }: PageProps<"/entrar">) {
  return (
    <main>
      <h1>Entrar</h1>
      <p className="muted">Enviamos um link de acesso para o seu e-mail. Sem senha.</p>
      <div className="card">
        <Suspense fallback={null}>
          <RedirectIfSignedIn />
          <ErrorMessage searchParams={searchParams} />
        </Suspense>
        <form
          action={async (formData: FormData) => {
            "use server";
            await signIn("resend", { email: formData.get("email"), redirectTo: "/" });
          }}
        >
          <label htmlFor="email">E-mail</label>
          <input id="email" name="email" type="email" required autoComplete="email" />
          <button type="submit">Receber link de acesso</button>
        </form>
      </div>
    </main>
  );
}

async function RedirectIfSignedIn() {
  const session = await getSession();
  if (session?.user) redirect("/");
  return null;
}

async function ErrorMessage({ searchParams }: Pick<PageProps<"/entrar">, "searchParams">) {
  const { error } = await searchParams;
  if (typeof error !== "string") return null;
  return <p className="error">{errorMessages[error] ?? "Não deu para entrar. Tente de novo."}</p>;
}
