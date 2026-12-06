import { describe, expect, it } from "vitest";
import { screenCsv } from "@/server/screen-export";
import type { OpportunityRow } from "@/app/oportunidades/columns";

describe("screen export", () => {
  it("writes one header and one row per asset, quoting text and leaving gaps empty", () => {
    const row = {
      ticker: "ABCD3",
      name: 'Empresa "A", S.A.',
      kind: "stock",
      sector: null,
      rank: 2,
      close: 10,
      avgCash5: 0.8,
      bazinCeiling: 13.3333,
      graham: null,
      newLowLast5: false,
      rules: [
        { id: "dip-20", label: "", ok: true },
        { id: "below-bazin", label: "", ok: null },
      ],
    } as unknown as OpportunityRow;
    const [head, line] = screenCsv([row]).trim().split("\n");
    const cols = head!.split(",");
    const cells = Object.fromEntries(
      cols.map((c, i) => [c, line!.match(/("([^"]|"")*"|[^,]*)(,|$)/g)![i]!.replace(/,$/, "")]),
    );
    expect(cells.ticker).toBe("ABCD3");
    expect(cells.name).toBe('"Empresa ""A"", S.A."');
    expect(cells.list_rank).toBe("2");
    expect(cells.dy_60m_avg).toBe("0.08");
    expect(cells.bazin_margin).toBe("0.33333");
    expect(cells.graham).toBe("");
    expect(cells.new_low_last5).toBe("0");
    expect(cells["rule_below-bazin"]).toBe("");
    expect(cols).not.toContain("position");
    expect(cols).not.toContain("held");
  });
});
