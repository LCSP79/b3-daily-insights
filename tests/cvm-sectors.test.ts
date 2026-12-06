import { describe, expect, it } from "vitest";
import { sectorsFromCad } from "@/server/cvm";

describe("CVM register sectors", () => {
  it("maps CVM codes to their sector, an active registration winning", () => {
    const csv = [
      "CNPJ_CIA;DENOM_SOCIAL;SIT;CD_CVM;SETOR_ATIV",
      "00.000.000/0001-91;BANCO DO BRASIL S.A.;ATIVO;001023;Bancos",
      "33.000.167/0001-01;PETROLEO BRASILEIRO S.A. PETROBRAS;CANCELADA;9512;Petróleo e Gás (velho)",
      "33.000.167/0001-01;PETROLEO BRASILEIRO S.A. PETROBRAS;ATIVO;9512;Petróleo e Gás",
      "11.111.111/0001-11;SEM SETOR;ATIVO;12345;",
    ].join("\n");
    expect(sectorsFromCad(csv)).toEqual({ "1023": "Bancos", "9512": "Petróleo e Gás" });
  });
});
