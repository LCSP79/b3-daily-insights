"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  importSeedAction,
  ingestDayAction,
  ingestYearAction,
  previewDigestAction,
  refreshEventsAction,
  refreshBcbAction,
  refreshCashHistoryAction,
  refreshCvmAction,
  refreshTargetsAction,
  sendDigestAction,
  type ActionState,
} from "./actions";

function Result({ state, pending }: { state: ActionState | null; pending: boolean }) {
  const router = useRouter();
  // Refresh the status and run list once an action finishes.
  useEffect(() => {
    if (state) router.refresh();
  }, [state, router]);
  if (pending) return <p className="muted">Executando… pode levar até alguns minutos.</p>;
  if (!state) return null;
  return (
    <div className="result">
      <p className={state.ok ? "ok" : "error"}>{state.message}</p>
      {state.detail ? <pre>{state.detail}</pre> : null}
    </div>
  );
}

export function ImportSeedForm() {
  const [state, action, pending] = useActionState(importSeedAction, null);
  return (
    <form action={action}>
      <button type="submit" disabled={pending}>
        Importar carteira, aportes e renda fixa do arquivo inicial
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}

export function IngestDayForm({ defaultDate }: { defaultDate: string }) {
  const [state, action, pending] = useActionState(ingestDayAction, null);
  return (
    <form action={action}>
      <label htmlFor="ingest-date">Pregão</label>
      <input id="ingest-date" name="date" type="date" defaultValue={defaultDate} required />
      <label className="check">
        <input type="checkbox" name="force" /> recarregar mesmo se já estiver carregado
      </label>
      <button type="submit" disabled={pending}>
        Baixar pregão da B3
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}

export function IngestYearForm({ defaultYear }: { defaultYear: number }) {
  const [state, action, pending] = useActionState(ingestYearAction, null);
  return (
    <form action={action}>
      <label htmlFor="ingest-year">Ano</label>
      <input
        id="ingest-year"
        name="year"
        type="number"
        min={2000}
        defaultValue={defaultYear}
        required
      />
      <button type="submit" disabled={pending}>
        Baixar ano inteiro
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}

export function DigestForms({ defaultDate }: { defaultDate: string }) {
  const [preview, previewAction, previewing] = useActionState(previewDigestAction, null);
  const [sent, sendAction, sending] = useActionState(sendDigestAction, null);
  return (
    <>
      <form action={previewAction}>
        <label htmlFor="digest-date">Pregão</label>
        <input id="digest-date" name="date" type="date" defaultValue={defaultDate} required />
        <button type="submit" disabled={previewing}>
          Pré-visualizar e-mail
        </button>
        <Result state={preview} pending={previewing} />
      </form>
      <form action={sendAction}>
        <input type="hidden" name="date" value={defaultDate} />
        <label className="check">
          <input type="checkbox" name="force" /> enviar de novo se já foi enviado
        </label>
        <button type="submit" disabled={sending}>
          Enviar e-mail de {defaultDate.split("-").reverse().join("/")}
        </button>
        <Result state={sent} pending={sending} />
      </form>
    </>
  );
}

export function RefreshEventsForm() {
  const [state, action, pending] = useActionState(refreshEventsAction, null);
  return (
    <form action={action}>
      <button type="submit" disabled={pending}>
        Atualizar proventos (carteira + próximo lote)
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}

export function RefreshBcbForm() {
  const [state, action, pending] = useActionState(refreshBcbAction, null);
  return (
    <form action={action}>
      <button type="submit" disabled={pending}>
        Atualizar CDI, dólar australiano e Focus
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}

export function RefreshCashHistoryForm() {
  const [state, action, pending] = useActionState(refreshCashHistoryAction, null);
  return (
    <form action={action}>
      <button type="submit" disabled={pending}>
        Carregar histórico de proventos (5 anos)
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}

export function RefreshCvmForm() {
  const [state, action, pending] = useActionState(refreshCvmAction, null);
  return (
    <form action={action}>
      <button type="submit" disabled={pending}>
        Carregar balanços da CVM
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}

export function RefreshTargetsForm() {
  const [state, action, pending] = useActionState(refreshTargetsAction, null);
  return (
    <form action={action}>
      <button type="submit" disabled={pending}>
        Buscar preços-alvo nas notícias
      </button>
      <Result state={state} pending={pending} />
    </form>
  );
}
