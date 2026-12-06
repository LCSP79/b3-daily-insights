import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";
import { MongoClient, type Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildDigest,
  performanceFor,
  refreshTickers,
  refreshNextBatch,
  importTransactionsCsv,
  ingestDay,
  ingestYear,
  runDaily,
  sendDigest,
} from "@/server/jobs";
import { displayStatus, issuerCoverage, recentRuns, storageStats } from "@/server/store";
import type { SendEmail } from "@/server/email";
import { closeCandleStart, ingestCrypto } from "@/server/crypto";
import { renderDigestText } from "@/core/digest";
import {
  buildDashboard,
  buildProjection,
  importPhase3Seeds,
  refreshBcb,
  snapshotValuation,
} from "@/server/portfolio";
import { cotahistFile, SEED_PRICES_D1, SEED_PRICES_D2 } from "../fixtures/cotahist";

/**
 * Runs the jobs against a real MongoDB. In CI a mongo:8 service provides
 * MONGODB_URI_TEST; locally the suite is skipped when it is not set.
 */
const uri = process.env.MONGODB_URI_TEST;

const latin1 = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0) & 0xff);
const zipped = (name: string, text: string) => zipSync({ [name]: latin1(text) });

/** Fake B3: serves fixture files by name, 404 for anything else. */
function fakeB3(files: Record<string, string>): typeof fetch {
  return async (input) => {
    const name = String(input).split("/").pop()!;
    const text = files[name];
    if (!text) return new Response("", { status: 404 });
    return new Response(Buffer.from(zipped(name.replace(".ZIP", ".TXT"), text)), { status: 200 });
  };
}

const b3 = fakeB3({
  "COTAHIST_D03122026.ZIP": cotahistFile([{ date: "20261203", prices: SEED_PRICES_D1 }]),
  "COTAHIST_D04122026.ZIP": cotahistFile([{ date: "20261204", prices: SEED_PRICES_D2 }]),
  "COTAHIST_A2025.ZIP": cotahistFile([
    { date: "20250102", prices: { BBAS3: 27.0, PETR4: 36.0 } },
    { date: "20250103", prices: { BBAS3: 27.5, PETR4: 36.5 } },
  ]),
});

/** Fake B3 company/fund pages: TRXF pays R$ 0,93 monthly; everyone else has nothing. */
const fakeEvents: typeof fetch = async (input) => {
  const url = String(input);
  const params = JSON.parse(Buffer.from(url.split("/").pop()!, "base64").toString());
  const code = params.identifierFund ?? params.issuingCompany;
  if (code === "TRXF") {
    const body = {
      code: "TRXF",
      cashDividends: [
        {
          isinCode: "BRTRXFCTF003",
          rate: "0,93000000000",
          label: "RENDIMENTO",
          lastDatePrior: "30/11/2026",
          paymentDate: "14/12/2026",
        },
        {
          isinCode: "BRTRXFCTF003",
          rate: "0,93000000000",
          label: "RENDIMENTO",
          lastDatePrior: "30/10/2026",
          paymentDate: "16/11/2026",
        },
        {
          isinCode: "BRTRXFCTF003",
          rate: "0,90000000000",
          label: "RENDIMENTO",
          lastDatePrior: "07/12/2026",
          paymentDate: "15/12/2026",
        },
      ],
      stockDividends: [],
    };
    return new Response(JSON.stringify(JSON.stringify(body)), { status: 200 });
  }
  return new Response('""', { status: 200 });
};

/** Fake Binance: a close candle for any symbol/date asked. */
const fakeBinance: typeof fetch = async (input) => {
  const url = new URL(String(input));
  const start = Number(url.searchParams.get("startTime"));
  const price = url.searchParams.get("symbol") === "BTCBRL" ? "276679.00" : "8653.94";
  return new Response(
    JSON.stringify([[start, price, price, price, price, "1", start + 3599999, "1000", 10]]),
    {
      status: 200,
    },
  );
};

const sent: { to: string; subject: string; text: string }[] = [];
const fakeSend: SendEmail = async (msg) => {
  sent.push(msg);
  return { ok: true, id: `fake-${sent.length}` };
};

describe.skipIf(!uri)("jobs against MongoDB", () => {
  let client: MongoClient;
  let db: Db;

  beforeAll(async () => {
    client = await new MongoClient(uri!).connect();
    db = client.db(`b3_test_${Date.now()}`);
  });

  afterAll(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  it("ingests a day and is idempotent", async () => {
    const r1 = await ingestDay(db, "2026-12-03", { download: { fetchImpl: b3 } });
    expect(r1).toEqual({ status: "ok", date: "2026-12-03", rows: 23 });
    expect(await ingestDay(db, "2026-12-03", { download: { fetchImpl: b3 } })).toMatchObject({
      status: "already",
    });
    const forced = await ingestDay(db, "2026-12-03", { force: true, download: { fetchImpl: b3 } });
    expect(forced).toMatchObject({ status: "ok", rows: 23 });
    expect(await db.collection("quotes").countDocuments({})).toBe(23);
  });

  it("reports unpublished files and non-trading days", async () => {
    expect(await ingestDay(db, "2026-12-07", { download: { fetchImpl: b3 } })).toEqual({
      status: "not_published",
      date: "2026-12-07",
    });
    expect((await ingestDay(db, "2026-12-05")).status).toBe("not_trading_day");
  });

  it("loads a year and marks its days as ingested", async () => {
    const r = await ingestYear(db, 2025, { download: { fetchImpl: b3 } });
    expect(r).toMatchObject({ status: "ok", rows: 4, days: 2 });
    expect(await ingestDay(db, "2025-01-03", { download: { fetchImpl: b3 } })).toMatchObject({
      status: "already",
    });
  });

  it("imports the seed once, however many times it runs", async () => {
    const csv = readFileSync(join(process.cwd(), "data/seed/transactions_seed.csv"), "utf8");
    const first = await importTransactionsCsv(db, csv, "seed");
    expect(first.status).toBe("ok");
    expect(first.inserted).toBe(54);
    expect(first.pending).toHaveLength(0);
    const again = await importTransactionsCsv(db, csv, "seed");
    expect(again).toMatchObject({ inserted: 0, existing: 54 });
  });

  it("fetches proventos for holdings and in rotating batches", async () => {
    const held = await refreshTickers(db, ["TRXF11", "BBAS3", "GOLD11"], {
      fetchImpl: fakeEvents,
      delayMs: 0,
    });
    // GOLD11 is an ETF and is skipped; BBAS has no events in the fake.
    expect(held).toMatchObject({ ok: 1, empty: 1, events: 3 });
    const batch = await refreshNextBatch(db, new Date("2026-12-05T00:00:00Z"), 5, {
      fetchImpl: fakeEvents,
      delayMs: 0,
    });
    expect(batch.batch).toBe(5);
    const cov = await issuerCoverage(db, "2026-11-05");
    expect(cov.fetched).toBeGreaterThanOrEqual(7);
  });

  it("prices crypto at the B3 close and survives a B3 re-ingest", async () => {
    const r = await ingestCrypto(db, ["BTC", "ETH"], "2026-12-04", { fetchImpl: fakeBinance });
    expect(r).toEqual({ date: "2026-12-04", saved: ["BTC", "ETH"], missing: [] });
    expect(closeCandleStart("2026-12-04")).toBe(Date.UTC(2026, 11, 4, 20));
    await ingestDay(db, "2026-12-04", { force: true, download: { fetchImpl: b3 } });
    expect(await db.collection("quotes").countDocuments({ ticker: "BTC" })).toBe(2); // 03/12 and 04/12
  });

  it("builds the digest from the database", async () => {
    await ingestDay(db, "2026-12-04", { download: { fetchImpl: b3 } });
    const digest = await buildDigest(db, "2026-12-04");
    expect(digest.position.rows).toHaveLength(25);
    expect(digest.position.missingPrices).toEqual([]);
    const bbas3 = digest.position.rows.find((r) => r.ticker === "BBAS3")!;
    expect(bbas3.close).toBe(16.35);
    expect(bbas3.dayChangePct).toBeCloseTo(16.35 / 16 - 1, 10);
    // TRXF11: 40 units held on the 30/11 data-com (bought 10–13/11); the 30/10 one predates the buys.
    const trxf = digest.position.rows.find((r) => r.ticker === "TRXF11")!;
    expect(trxf.incomeReceived).toBeCloseTo(37.2, 10);
    expect(
      digest.insights.some((i) => i.rule === "upcoming-ex-date" && i.ticker === "TRXF11"),
    ).toBe(true);
    const text = renderDigestText(digest);
    expect(text).toContain("POSIÇÃO DO DIA — pregão de 04/12/2026");
    expect(text).toContain("Rendimento de TRXF11: R$ 0,90 por cota/ação, data-com 07/12/2026");
    expect(text).toContain("RENT3 subiu 6,1% no dia");
  });

  it("sends the digest once per session", async () => {
    const digest = await buildDigest(db, "2026-12-04");
    expect((await sendDigest(db, digest, "owner@example.com", { send: fakeSend })).status).toBe(
      "sent",
    );
    expect((await sendDigest(db, digest, "owner@example.com", { send: fakeSend })).status).toBe(
      "already_sent",
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/^Carteira em 04\/12\/2026: /);
  });

  it("daily job: waits for B3, then sends, then does nothing", async () => {
    // Monday 07/12 after the close: file not published yet.
    const mondayEvening = new Date("2026-12-07T23:00:00Z");
    expect(
      await runDaily(db, mondayEvening, "owner@example.com", {
        download: { fetchImpl: b3 },
        send: fakeSend,
        eventsFetch: fakeEvents,
        cryptoFetch: fakeBinance,
      }),
    ).toEqual({
      status: "waiting_for_b3",
      session: "2026-12-07",
    });
    // Friday's session was already sent above.
    const saturdayMorningSydney = new Date("2026-12-04T23:00:00Z");
    expect(
      await runDaily(db, saturdayMorningSydney, "owner@example.com", {
        download: { fetchImpl: b3 },
        send: fakeSend,
        eventsFetch: fakeEvents,
        cryptoFetch: fakeBinance,
      }),
    ).toEqual({
      status: "already_sent",
      session: "2026-12-04",
    });
    expect(sent).toHaveLength(1);
  });

  it("lists recent runs without the per-day markers of yearly loads", async () => {
    const runs = await recentRuns(db, 50);
    expect(runs.some((r) => r.message?.startsWith("from yearly"))).toBe(false);
    expect(runs.some((r) => r._id === "year:2025")).toBe(true);
  });

  it("shows a run stuck in 'running' for minutes as interrupted", () => {
    const old = { status: "running" as const, startedAt: new Date(Date.now() - 10 * 60_000) };
    expect(displayStatus(old)).toBe("interrupted");
    expect(displayStatus({ ...old, startedAt: new Date() })).toBe("running");
  });

  it("Phase 3: imports flows, fixed income and valuations idempotently", async () => {
    const seed = (n: string) => readFileSync(join(process.cwd(), "data/seed", n), "utf8");
    const files = {
      cashFlows: seed("cash_flows_seed.csv"),
      fixedIncome: seed("fixed_income_seed.csv"),
      valuations: seed("valuations_seed.csv"),
      receivables: seed("receivables_seed.csv"),
    };
    const first = await importPhase3Seeds(db, files);
    expect(first.flows.inserted).toBe(97);
    expect(first.lots).toBe(13);
    expect(first.receivables).toBe(8);
    const again = await importPhase3Seeds(db, files);
    expect(again.flows).toEqual({ inserted: 0, existing: 97 });
  });

  it("Phase 3: loads CDI, AUD and Focus from (fake) BCB", async () => {
    const cdiRows = readFileSync(
      join(process.cwd(), "tests/fixtures/cdi-bcb-2025-2026.csv"),
      "utf8",
    )
      .trim()
      .split("\n")
      .slice(1)
      .map((l) => {
        const [d, v] = l.split(",");
        return { data: `${d!.slice(8, 10)}/${d!.slice(5, 7)}/${d!.slice(0, 4)}`, valor: v };
      });
    const fake: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("sgs.12")) return Response.json(cdiRows);
      if (url.includes("PTAX"))
        return Response.json({
          value: [
            {
              cotacaoCompra: 3.4914,
              cotacaoVenda: 3.4938,
              dataHoraCotacao: "2026-12-04 13:05:00.0",
            },
          ],
        });
      return Response.json({
        value: [
          { Data: "2026-11-27", DataReferencia: "2026", Mediana: 13.75 },
          { Data: "2026-11-27", DataReferencia: "2027", Mediana: 13 },
          { Data: "2026-11-20", DataReferencia: "2026", Mediana: 14 },
        ],
      });
    };
    const r = await refreshBcb(db, "2026-12-05", { fetchImpl: fake });
    expect(r.errors).toEqual([]);
    expect(r.cdi).toBe(390);
    expect(r.focus).toEqual({ asOf: "2026-11-27", byYear: { "2026": 13.75, "2027": 13 } });
  });

  it("Phase 3: builds the dashboard and projection", async () => {
    const d = (await buildDashboard(db, "2026-12-04"))!;
    expect(d.contributed).toBeCloseTo(249_981.75, 2);
    // Acceptance (PLAN §4.10): CDI shadow on 04/12/2026 within R$ 1 of the workbook.
    expect(Math.abs(d.shadow!.value - 279_633.99)).toBeLessThan(1);
    expect(d.fixedIncomeTotal + d.cash).toBeCloseTo(174_640.05 + 2_515.77, 2);
    expect(d.total).toBeCloseTo(
      d.holdings.total.marketValue + d.fixedIncomeTotal + d.cash + d.receivablesTotal,
      6,
    );
    expect(d.receivables.every((r) => r.net > 0 && r.net <= r.gross)).toBe(true);
    // CMIG4/VIVT3 sold before the trade history: typed from XP's screen (R$ 198,05 gross).
    const manual = d.receivables.filter((r) => r.source === "manual");
    expect(manual).toHaveLength(8);
    expect(manual.reduce((s, r) => s + r.gross, 0)).toBeCloseTo(198.05, 2);
    expect(d.reserve!.months).toBeGreaterThan(0);
    expect(d.allocation.reduce((s, a) => s + a.weight, 0)).toBeCloseTo(1, 9);
    expect(d.byAccount.map((a) => a.account).sort()).toEqual(["Binance", "XP"]);
    expect(d.byAccount.reduce((s, a) => s + a.value, 0)).toBeCloseTo(d.total, 6);
    expect(d.byAccount.reduce((s, a) => s + a.contributed, 0)).toBeCloseTo(d.contributed, 6);
    const m = d.monthly.find((x) => x.month === "2026-11")!;
    expect(m.real).toBe(259_854); // last manual snapshot in November
    expect(d.monthly.at(-1)!.real).toBeCloseTo(d.total, 6);
    expect(d.xirr.cdi!).toBeGreaterThan(0.13);

    // Account filter: each account on its own adds up to the whole.
    const xp = (await buildDashboard(db, "2026-12-04", { account: "XP" }))!;
    const bn = (await buildDashboard(db, "2026-12-04", { account: "Binance" }))!;
    expect(bn.holdings.rows.every((r) => r.assetClass === "crypto")).toBe(true);
    expect(bn.fixedIncome).toEqual([]);
    expect(xp.total + bn.total).toBeCloseTo(d.total, 6);
    expect(xp.contributed + bn.contributed).toBeCloseTo(d.contributed, 6);
    expect(bn.monthly.find((x) => x.month === "2026-11")!.real).toBe(22_100); // crypto typed on 05/11
    expect(bn.accounts).toEqual(["Binance", "XP"]);
    expect(d.fixedIncome.every((f) => f.dayGain >= 0)).toBe(true);
    // Result by class: today's market part matches the positions table, renda
    // fixa matches its own table, and the accounts add up to the whole.
    const market = d.periods.classes.filter((c) => c.key !== "fixed_income");
    expect(market.reduce((s, c) => s + c.day.gain, 0)).toBeCloseTo(
      d.holdings.total.dayChangeValue!,
      2,
    );
    expect(market.reduce((s, c) => s + c.value, 0)).toBeCloseTo(d.holdings.total.marketValue, 2);
    expect(market.reduce((s, c) => s + c.vsCost.gain, 0)).toBeCloseTo(
      d.holdings.total.pnl + d.holdings.rows.reduce((s, r) => s + r.incomeReceived, 0),
      2,
    );
    expect(d.periods.total.value).toBeCloseTo(d.total, 2); // matches the patrimônio
    const rf = d.periods.classes.find((c) => c.key === "fixed_income")!;
    expect(rf.value).toBeCloseTo(d.fixedIncomeTotal, 2);
    expect(rf.day.gain).toBeCloseTo(
      d.fixedIncome.reduce((s, f) => s + f.dayGain, 0),
      2,
    );
    expect(d.periods.cdi.year!).toBeGreaterThan(d.periods.cdi.month!);
    expect(d.periods.cdi.day!).toBeGreaterThan(0);
    for (const k of ["day", "month", "year", "l12m"] as const)
      expect(xp.periods.total[k].gain + bn.periods.total[k].gain).toBeCloseTo(
        d.periods.total[k].gain,
        6,
      );
    expect(await snapshotValuation(db, d)).toBe(0); // manual snapshot for 04/12 wins
    const p = await buildProjection(db, d);
    expect(p.focusPts!.find((x) => x.month === "2030-12")!.contributed).toBeCloseTo(
      d.contributed + 440_000 + 240_000,
      2,
    );
  });

  it("computes 3m, 6m, YTD and 12m returns for screened tickers", async () => {
    const p = await performanceFor(db, ["BBAS3"], "2026-12-04");
    // The fixture DB has no BBAS3 session within the year before 03/12/2026,
    // so every window lacks a starting price: null, never a made-up 0%.
    expect(p.get("BBAS3")).toEqual({
      return1d: expect.closeTo(16.35 / 16 - 1, 9), // 03/12 → 04/12
      returnMtd: null,
      return1w: null,
      return1m: null,
      return3m: null,
      return6m: null,
      returnYtd: null,
      return12m: null,
    });
  });

  it("reports storage use", async () => {
    const s = await storageStats(db);
    expect(s.transactions).toBe(54);
    expect(s.firstQuoteDate).toBe("2025-01-02");
    expect(s.lastQuoteDate).toBe("2026-12-04");
    expect(s.totalMB).toBeGreaterThan(0);
  });
});
