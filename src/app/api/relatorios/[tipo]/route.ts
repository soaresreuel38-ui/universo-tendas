import { NextResponse, type NextRequest } from "next/server";
import { can } from "@/lib/domain";
import { getCurrentUser } from "@/server/auth/session";
import { launchesPdf, pdfResponse } from "@/server/pdf/render";
import { fullReport, launchReport, reportData, reportTable, resolvePeriod, toCsv } from "@/server/reports";

export async function GET(request: NextRequest, ctx: { params: Promise<{ tipo: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Não autenticado.", { status: 401 });
  if (!can(user.role, "report.view")) return new NextResponse("Sem permissão.", { status: 403 });
  const { tipo } = await ctx.params;
  const sp = request.nextUrl.searchParams;
  const period = resolvePeriod(sp.get("periodo") ?? undefined, sp.get("de") ?? undefined, sp.get("ate") ?? undefined, sp.get("mes") ?? undefined);
  if (tipo === "lancamentos-pdf") return pdfResponse(await launchesPdf(period, await launchReport(period)), sp.get("baixar") === "1");
  const data = await reportData(period);
  let file: { name: string; csv: string } | null = null;
  if (tipo === "completo") file = fullReport(data, period);
  else {
    const table = reportTable(tipo, data);
    if (table) file = { name: table.name, csv: toCsv(table.header, table.rows) };
  }
  if (!file) return new NextResponse("Relatório não encontrado.", { status: 404 });
  const suffix = period.month ?? `${period.from}_${period.to}`;
  return new NextResponse(file.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.name}_${suffix}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
