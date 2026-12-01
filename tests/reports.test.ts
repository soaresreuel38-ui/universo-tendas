import { describe, expect, it } from "vitest";
import { monthLabel, resolvePeriod, shiftMonth } from "@/server/reports";

describe("relatórios: período mensal", () => {
  it("escolhe qualquer mês, com o primeiro e o último dia corretos", () => {
    const nov = resolvePeriod("mes", undefined, undefined, "2026-11");
    expect([nov.key, nov.month, nov.from, nov.to]).toEqual(["mes", "2026-11", "2026-11-01", "2026-11-30"]);
    expect(nov.label).toBe("Novembro de 2026 (01/11/2026 a 30/11/2026)");
    expect(resolvePeriod("mes", undefined, undefined, "2028-02").to).toBe("2028-02-29");
    expect(resolvePeriod("mes", undefined, undefined, "2026-12").to).toBe("2026-12-31");
  });

  it("o mês começa e termina à meia-noite de Sinop (UTC-4)", () => {
    const p = resolvePeriod("mes", undefined, undefined, "2026-11");
    expect(p.start.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(p.end.toISOString()).toBe("2026-12-01T04:00:00.000Z");
  });

  it("mês inválido volta para o mês atual; outros períodos não têm mês", () => {
    expect(resolvePeriod("mes", undefined, undefined, "2026-13").month).toBe(resolvePeriod().month);
    expect(resolvePeriod("semana").month).toBeNull();
    expect(resolvePeriod("personalizado", "2026-11-03", "2026-11-10").month).toBeNull();
  });

  it("navega entre meses, inclusive na virada do ano", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(monthLabel("2027-03")).toBe("Março de 2027");
  });
});
