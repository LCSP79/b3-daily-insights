import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { classLabel, formatBRL, formatDate } from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import { PROVISIONAL_RULES, runScreen } from "@/core/screen";
import { screenCandidates } from "@/server/jobs";
import { latestQuoteDate } from "@/server/store";
import { Nav } from "@/components/Nav";

export const maxDuration = 60;

export default function OportunidadesPage() {
  return (
    <main className="dash">
      <Nav current="/oportunidades" />
      <Suspense fallback={<p className="muted">Procurando oportunidades…</p>}>
        <Oportunidades />
      </Suspense>
    </main>
  );
}

async function Oportunidades() {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");
  const db = await getDb();
  const last = await latestQuoteDate(db);
  if (!last) return <p className="muted">Ainda não há cotações.</p>;

  // Holdings are kept in the list here (marked), unlike the email.
  const rules = { ...PROVISIONAL_RULES, maxResults: 20 };
  const result = runScreen(await screenCandidates(db, last), rules);

  return (
    <>
      <section className="card">
        <h2>
          Boas oportunidades de compra<small>{rules.name}</small>
        </h2>
        <p className="muted">
          Fechamento de {formatDate(last)}. Estas ainda são <strong>regras provisórias</strong>; as
          regras de &quot;comprar na queda empresas saudáveis&quot; entram depois da sua aprovação.
        </p>
        <ul className="plain" style={{ marginBottom: "1rem" }}>
          {result.ruleLabels.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        {result.hits.length ? (
          <div className="scroll-x">
            <table className="num">
              <thead>
                <tr>
                  <th>Ativo</th>
                  <th>Tipo</th>
                  <th className="n">Preço</th>
                  <th>Por quê</th>
                </tr>
              </thead>
              <tbody>
                {result.hits.map((h) => (
                  <tr key={h.ticker}>
                    <td>
                      <Link href={`/ativo/${h.ticker}`}>{h.ticker}</Link>
                    </td>
                    <td>{classLabel(h.kind)}</td>
                    <td className="n">{formatBRL(h.close)}</td>
                    <td>{h.reasons.join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Nenhum ativo passou em todas as regras hoje.</p>
        )}
        <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.75rem 0 0" }}>
          {result.skipped} ativos ficaram de fora por falta de dados (proventos ainda não carregados
          ou pouco histórico).
        </p>
      </section>
      <div className="notes">
        <p>{DISCLAIMER}</p>
      </div>
    </>
  );
}
