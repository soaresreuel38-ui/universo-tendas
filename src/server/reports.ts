import "server-only";
import { CONTRACT_STATUS_LABEL, MOVEMENT_LABEL, PAYMENT_METHOD_LABEL, RENTAL_STATUS_LABEL, effectiveContractStatus, effectiveStatus } from "@/lib/domain";
import { fmtDateTime, seq } from "@/lib/format";
import { DATE_KEY_RE, addDays, addMonths, startOfDay, startOfMonthKey, startOfWeekKey, todayKey } from "@/lib/time";
import { prisma } from "./db";

export type Period = { key: string; from: string; to: string; start: Date; end: Date; label: string; month: string | null };

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** "2026-11" → "Novembro de 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} de ${y}`;
}

/** Mês vizinho no formato "AAAA-MM". */
export function shiftMonth(month: string, delta: number): string {
  return addMonths(`${month}-01`, delta).slice(0, 7);
}

/** `mes` (AAAA-MM) escolhe qual mês mostrar no período "Mês"; sem ele, o mês atual. */
export function resolvePeriod(p?: string, de?: string, ate?: string, mes?: string): Period {
  const today = todayKey();
  let from = today;
  let to = today;
  let key = p ?? "mes";
  if (key === "hoje") {
    from = to = today;
  } else if (key === "semana") {
    from = startOfWeekKey(today);
    to = addDays(from, 6);
  } else if (key === "personalizado" && de && ate && DATE_KEY_RE.test(de) && DATE_KEY_RE.test(ate) && de <= ate) {
    from = de;
    to = ate;
  } else {
    key = "mes";
    from = mes && MONTH_RE.test(mes) ? `${mes}-01` : startOfMonthKey(today);
    to = addDays(addMonths(from, 1), -1);
  }
  const f = (k: string) => k.split("-").reverse().join("/");
  const month = key === "mes" ? from.slice(0, 7) : null;
  return {
    key,
    from,
    to,
    start: startOfDay(from),
    end: startOfDay(addDays(to, 1)),
    label: month ? `${monthLabel(month)} (${f(from)} a ${f(to)})` : from === to ? f(from) : `${f(from)} a ${f(to)}`,
    month,
  };
}

const BILLABLE = { notIn: ["ORCAMENTO", "CANCELADA"] as ("ORCAMENTO" | "CANCELADA")[] };

export async function reportData(period: Period) {
  const range = { gte: period.start, lt: period.end };
  const [rentals, sales, movements, topRented, topSold, maintenanceOpen, losses, contracts, damages, launched, payments] = await Promise.all([
    prisma.rental.findMany({
      where: { departureAt: range, status: BILLABLE },
      include: { customer: { select: { name: true } }, items: { include: { product: { select: { name: true } } } } },
      orderBy: { departureAt: "asc" },
    }),
    prisma.sale.findMany({
      where: { soldAt: range },
      include: { customer: { select: { name: true } }, user: { select: { name: true } }, items: { include: { product: { select: { name: true } } } } },
      orderBy: { soldAt: "asc" },
    }),
    prisma.stockMovement.findMany({
      where: { occurredAt: range },
      include: { product: { select: { name: true } }, user: { select: { name: true } }, rental: { select: { number: true } }, sale: { select: { number: true } } },
      orderBy: { occurredAt: "asc" },
    }),
    prisma.rentalItem.groupBy({
      by: ["productId"],
      where: { rental: { departureAt: range, status: BILLABLE } },
      _sum: { quantity: true },
      _count: { rentalId: true },
    }),
    prisma.saleItem.groupBy({
      by: ["productId"],
      where: { sale: { soldAt: range, status: "CONCLUIDA" } },
      _sum: { quantity: true },
    }),
    prisma.maintenance.findMany({ where: { status: "ABERTA" }, include: { product: { select: { name: true } }, unit: { select: { code: true } } }, orderBy: { openedAt: "asc" } }),
    prisma.stockMovement.findMany({
      where: { occurredAt: range, type: { in: ["PERDA", "PENDENCIA", "PENDENCIA_PERDIDA", "DANIFICADO_RETORNO", "DESCARTE_MANUTENCAO"] } },
      include: { product: { select: { name: true } }, user: { select: { name: true } }, rental: { select: { number: true } } },
      orderBy: { occurredAt: "asc" },
    }),
    prisma.contract.findMany({
      where: { createdAt: range },
      include: {
        customer: { select: { name: true } },
        rental: { select: { number: true, departureAt: true, departedAt: true } },
        signatures: { select: { party: true, method: true, signedAt: true } },
      },
      orderBy: { number: "asc" },
    }),
    prisma.damageReport.findMany({
      where: { createdAt: range },
      include: {
        product: { select: { name: true } },
        rental: { select: { number: true } },
        reportedBy: { select: { name: true } },
        _count: { select: { photos: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    // Tudo o que foi lançado no período, pela data de cadastro (inclui orçamentos e canceladas).
    prisma.rental.findMany({
      where: { createdAt: range },
      include: { customer: { select: { name: true } }, createdBy: { select: { name: true } }, items: { include: { product: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payment.findMany({
      where: { paidAt: range },
      include: {
        user: { select: { name: true } },
        rental: { select: { id: true, number: true, customer: { select: { name: true } } } },
        sale: { select: { id: true, number: true, customerName: true, customer: { select: { name: true } } } },
      },
      orderBy: { paidAt: "asc" },
    }),
  ]);

  const productIds = [...new Set([...topRented.map((t) => t.productId), ...topSold.map((t) => t.productId)])];
  const names = new Map((await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));

  // Faturamento de vendas considera itens (sem desconto) para o ranking e o total da venda para o faturamento.
  const saleRevenue = new Map<string, number>();
  for (const s of sales) if (s.status === "CONCLUIDA") for (const i of s.items) saleRevenue.set(i.productId, (saleRevenue.get(i.productId) ?? 0) + i.quantity * i.unitPriceCents);
  const rentRevenue = new Map<string, number>();
  for (const r of rentals) for (const i of r.items) rentRevenue.set(i.productId, (rentRevenue.get(i.productId) ?? 0) + i.quantity * i.unitPriceCents);

  const customers = new Map<string, { key: string; name: string; rentals: number; sales: number; total: number }>();
  for (const r of rentals) {
    const c = customers.get(r.customerId) ?? { key: r.customerId, name: r.customer.name, rentals: 0, sales: 0, total: 0 };
    c.rentals++;
    c.total += r.totalCents;
    customers.set(r.customerId, c);
  }
  for (const s of sales) {
    if (s.status !== "CONCLUIDA") continue;
    const k = s.customerId ?? `avulso:${s.customerName ?? ""}`;
    const c = customers.get(k) ?? { key: k, name: s.customer?.name ?? s.customerName ?? "Venda avulsa", rentals: 0, sales: 0, total: 0 };
    c.sales++;
    c.total += s.totalCents;
    customers.set(k, c);
  }

  const movementSummary = new Map<string, { count: number; qty: number }>();
  for (const m of movements) {
    const s = movementSummary.get(m.type) ?? { count: 0, qty: 0 };
    s.count++;
    s.qty += m.quantity;
    movementSummary.set(m.type, s);
  }

  return {
    rentals,
    sales,
    movements,
    movementSummary: [...movementSummary.entries()].map(([type, v]) => ({ type, label: MOVEMENT_LABEL[type as keyof typeof MOVEMENT_LABEL], ...v })),
    topRented: topRented
      .map((t) => ({ productId: t.productId, name: names.get(t.productId) ?? "?", qty: t._sum.quantity ?? 0, rentals: t._count.rentalId, revenue: rentRevenue.get(t.productId) ?? 0 }))
      .sort((a, b) => b.qty - a.qty),
    topSold: topSold
      .map((t) => ({ productId: t.productId, name: names.get(t.productId) ?? "?", qty: t._sum.quantity ?? 0, revenue: saleRevenue.get(t.productId) ?? 0 }))
      .sort((a, b) => b.qty - a.qty),
    maintenanceOpen,
    losses,
    contracts,
    damages,
    launched,
    payments,
    paymentsTotal: payments.reduce((s, p) => s + p.amountCents, 0),
    customers: [...customers.values()].sort((a, b) => b.total - a.total),
    rentalRevenue: rentals.reduce((s, r) => s + r.totalCents, 0),
    saleRevenue: sales.filter((s) => s.status === "CONCLUIDA").reduce((s, x) => s + x.totalCents, 0),
  };
}

export type ReportData = Awaited<ReturnType<typeof reportData>>;

const money = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** Tabelas para exportação (CSV com ; e BOM — abre direto no Excel em português). */
export function reportTable(kind: string, d: ReportData): { name: string; header: string[]; rows: Array<Array<string | number>> } | null {
  switch (kind) {
    case "movimentacoes":
      return {
        name: "movimentacoes",
        header: ["Data", "Produto", "Operação", "Quantidade", "Variação depósito", "Saldo total", "Usuário", "Motivo", "Referência", "Observação"],
        rows: d.movements.map((m) => [
          fmtDateTime(m.occurredAt),
          m.product.name,
          MOVEMENT_LABEL[m.type],
          m.quantity,
          m.delta,
          m.totalAfter,
          m.user.name,
          m.reason ?? "",
          m.rental ? `Locação #${seq(m.rental.number)}` : m.sale ? `Venda #${seq(m.sale.number)}` : "",
          m.notes ?? "",
        ]),
      };
    case "locacoes":
      return {
        name: "locacoes",
        header: ["Nº", "Cliente", "Evento", "Saída", "Retorno previsto", "Retorno real", "Status", "Produtos", "Valor (R$)"],
        rows: d.rentals.map((r) => [
          seq(r.number),
          r.customer.name,
          r.eventName,
          fmtDateTime(r.departureAt),
          fmtDateTime(r.expectedReturnAt),
          fmtDateTime(r.actualReturnAt),
          RENTAL_STATUS_LABEL[effectiveStatus(r)],
          r.items.map((i) => `${i.quantity} ${i.product.name}`).join(", "),
          money(r.totalCents),
        ]),
      };
    case "vendas":
      return {
        name: "vendas",
        header: ["Nº", "Data", "Cliente", "Produtos", "Responsável", "Status", "Valor (R$)"],
        rows: d.sales.map((s) => [
          seq(s.number),
          fmtDateTime(s.soldAt),
          s.customer?.name ?? s.customerName ?? "Venda avulsa",
          s.items.map((i) => `${i.quantity} ${i.product.name}`).join(", "),
          s.user.name,
          s.status === "CANCELADA" ? "Cancelada" : "Concluída",
          money(s.totalCents),
        ]),
      };
    case "mais-alugados":
      return { name: "produtos-mais-alugados", header: ["Produto", "Quantidade alugada", "Nº de locações", "Faturamento (R$)"], rows: d.topRented.map((t) => [t.name, t.qty, t.rentals, money(t.revenue)]) };
    case "mais-vendidos":
      return { name: "produtos-mais-vendidos", header: ["Produto", "Quantidade vendida", "Faturamento (R$)"], rows: d.topSold.map((t) => [t.name, t.qty, money(t.revenue)]) };
    case "manutencao":
      return {
        name: "em-manutencao",
        header: ["Produto", "Unidade", "Quantidade", "Motivo", "Desde"],
        rows: d.maintenanceOpen.map((m) => [m.product.name, m.unit ? `#${m.unit.code}` : "", m.quantity, m.reason, fmtDateTime(m.openedAt)]),
      };
    case "perdas":
      return {
        name: "perdidos-danificados",
        header: ["Data", "Produto", "Ocorrência", "Quantidade", "Locação", "Usuário", "Observação"],
        rows: d.losses.map((m) => [fmtDateTime(m.occurredAt), m.product.name, MOVEMENT_LABEL[m.type], m.quantity, m.rental ? `#${seq(m.rental.number)}` : "", m.user.name, m.notes ?? m.reason ?? ""]),
      };
    case "contratos":
      return {
        name: "contratos",
        header: ["Nº", "Emitido em", "Cliente", "Locação", "Situação", "Assinatura cliente", "Assinatura empresa", "Valor (R$)"],
        rows: d.contracts.map((c) => {
          const sig = (party: "CLIENTE" | "EMPRESA") => {
            const x = c.signatures.find((s) => s.party === party);
            return x ? `${x.method === "DIGITAL" ? "Eletrônica" : "Papel"} ${fmtDateTime(x.signedAt)}` : "Pendente";
          };
          return [
            seq(c.number),
            fmtDateTime(c.createdAt),
            c.customer.name,
            c.rental ? `#${seq(c.rental.number)}` : "",
            CONTRACT_STATUS_LABEL[effectiveContractStatus(c)],
            sig("CLIENTE"),
            sig("EMPRESA"),
            money((c.snapshot as { totalCents?: number } | null)?.totalCents ?? 0),
          ];
        }),
      };
    case "danos":
      return {
        name: "ocorrencias-de-danos",
        header: ["Data", "Locação", "Produto", "Quantidade", "Tipo de dano", "Descrição", "Responsável", "Fotos", "Registrado por"],
        rows: d.damages.map((x) => [
          fmtDateTime(x.createdAt),
          `#${seq(x.rental.number)}`,
          x.product.name,
          x.quantity,
          x.damageType,
          x.description,
          x.responsible ?? "",
          x._count.photos,
          x.reportedBy.name,
        ]),
      };
    case "lancamentos":
      return {
        name: "locacoes-lancadas",
        header: ["Nº", "Lançada em", "Origem", "Lançada por", "Cliente", "Evento", "Saída", "Retorno previsto", "Status", "Produtos", "Valor (R$)"],
        rows: d.launched.map((r) => [
          seq(r.number),
          fmtDateTime(r.createdAt),
          r.source === "SITE" ? "Site" : "Painel",
          r.createdBy?.name ?? "",
          r.customer.name,
          r.eventName,
          fmtDateTime(r.departureAt),
          fmtDateTime(r.expectedReturnAt),
          RENTAL_STATUS_LABEL[effectiveStatus(r)],
          r.items.map((i) => `${i.quantity} ${i.product.name}`).join(", "),
          money(r.totalCents),
        ]),
      };
    case "pagamentos":
      return {
        name: "pagamentos",
        header: ["Data", "Referência", "Cliente", "Forma", "Valor (R$)", "Registrado por", "Observação"],
        rows: d.payments.map((p) => [
          fmtDateTime(p.paidAt),
          p.rental ? `Locação #${seq(p.rental.number)}` : p.sale ? `Venda #${seq(p.sale.number)}` : "",
          p.rental?.customer.name ?? p.sale?.customer?.name ?? p.sale?.customerName ?? "",
          PAYMENT_METHOD_LABEL[p.method],
          money(p.amountCents),
          p.user.name,
          p.notes ?? "",
        ]),
      };
    case "clientes":
      return { name: "clientes", header: ["Cliente", "Locações", "Compras", "Total (R$)"], rows: d.customers.map((c) => [c.name, c.rentals, c.sales, money(c.total)]) };
    default:
      return null;
  }
}

/** Ordem das seções no relatório completo (um arquivo só). */
export const FULL_REPORT_SECTIONS: Array<[string, string]> = [
  ["lancamentos", "Locações lançadas no período (todas, inclusive orçamentos e canceladas)"],
  ["locacoes", "Locações com saída no período (faturamento)"],
  ["vendas", "Vendas"],
  ["pagamentos", "Pagamentos recebidos"],
  ["contratos", "Contratos emitidos"],
  ["movimentacoes", "Movimentações de estoque"],
  ["mais-alugados", "Produtos mais alugados"],
  ["mais-vendidos", "Produtos mais vendidos"],
  ["clientes", "Clientes"],
  ["danos", "Ocorrências de danos"],
  ["perdas", "Produtos perdidos / danificados"],
  ["manutencao", "Produtos em manutenção (situação atual)"],
];

/** Relatório completo do período: resumo + todas as seções, separadas por título, em um único CSV. */
export function fullReport(d: ReportData, period: Period): { name: string; csv: string } {
  const lines: Array<Array<string | number>> = [
    ["Relatório completo — Universo Tendas"],
    ["Período", period.label],
    [],
    ["Resumo"],
    ["Locações lançadas no período", d.launched.length],
    ["Locações com saída no período", d.rentals.length],
    ["Faturamento locações (R$)", money(d.rentalRevenue)],
    ["Vendas concluídas", d.sales.filter((s) => s.status === "CONCLUIDA").length],
    ["Faturamento vendas (R$)", money(d.saleRevenue)],
    ["Pagamentos recebidos (R$)", money(d.paymentsTotal)],
    ["Contratos emitidos", d.contracts.length],
    ["Movimentações de estoque", d.movements.length],
  ];
  for (const [kind, title] of FULL_REPORT_SECTIONS) {
    const t = reportTable(kind, d);
    if (!t) continue;
    lines.push([], [`${title} (${t.rows.length})`], t.header, ...(t.rows.length ? t.rows : [["Nenhum registro no período."]]));
  }
  return { name: "relatorio-completo", csv: csvText(lines) };
}

function csvText(rows: Array<Array<string | number>>): string {
  const esc = (v: string | number) => {
    let s = String(v);
    // Evita injeção de fórmulas ao abrir no Excel.
    if (/^[=+\-@\t\r]/.test(s) && typeof v === "string") s = `'${s}`;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}

export function toCsv(header: string[], rows: Array<Array<string | number>>): string {
  return csvText([header, ...rows]);
}


// ───────────────────────── Lançamentos do período (relatório simples) ─────────────────────────

export type Launch = {
  key: string;
  date: Date;
  kind: "Locação" | "Venda";
  number: number;
  href: string;
  customer: string;
  by: string;
  items: number;
  valueCents: number;
  canceled: boolean;
};

/**
 * Tudo o que foi lançado no período, um por linha, em ordem de data (modelo "vendas por período"):
 * locações pela data de cadastro (orçamentos ainda não aprovados ficam de fora) e vendas pela data da venda.
 * O que foi cancelado aparece na lista e é descontado em "Estornos"; o total geral é o líquido.
 */
export async function launchReport(period: Period) {
  const range = { gte: period.start, lt: period.end };
  const [rentals, sales] = await Promise.all([
    prisma.rental.findMany({
      where: { createdAt: range, status: { not: "ORCAMENTO" } },
      select: {
        id: true,
        number: true,
        createdAt: true,
        status: true,
        totalCents: true,
        source: true,
        customer: { select: { name: true } },
        createdBy: { select: { name: true } },
        items: { select: { quantity: true } },
      },
    }),
    prisma.sale.findMany({
      where: { soldAt: range },
      select: {
        id: true,
        number: true,
        soldAt: true,
        status: true,
        totalCents: true,
        customerName: true,
        customer: { select: { name: true } },
        user: { select: { name: true } },
        items: { select: { quantity: true } },
      },
    }),
  ]);
  const launches: Launch[] = [
    ...rentals.map((r) => ({
      key: `r-${r.id}`,
      date: r.createdAt,
      kind: "Locação" as const,
      number: r.number,
      href: `/admin/locacoes/${r.id}`,
      customer: r.customer.name,
      by: r.createdBy?.name ?? (r.source === "SITE" ? "Site" : "—"),
      items: r.items.reduce((s, i) => s + i.quantity, 0),
      valueCents: r.totalCents,
      canceled: r.status === "CANCELADA",
    })),
    ...sales.map((s) => ({
      key: `s-${s.id}`,
      date: s.soldAt,
      kind: "Venda" as const,
      number: s.number,
      href: `/admin/vendas/${s.id}`,
      customer: s.customer?.name ?? s.customerName ?? "Venda avulsa",
      by: s.user.name,
      items: s.items.reduce((sum, i) => sum + i.quantity, 0),
      valueCents: s.totalCents,
      canceled: s.status === "CANCELADA",
    })),
  ].sort((a, b) => a.date.getTime() - b.date.getTime() || a.number - b.number);
  const gross = launches.reduce((s, l) => s + l.valueCents, 0);
  const reversals = launches.filter((l) => l.canceled);
  const reversalsTotal = reversals.reduce((s, l) => s + l.valueCents, 0);
  return {
    launches,
    reversals,
    count: launches.length,
    gross,
    averageCents: launches.length ? Math.round(gross / launches.length) : 0,
    reversalsTotal,
    net: gross - reversalsTotal,
  };
}

export type LaunchReport = Awaited<ReturnType<typeof launchReport>>;
