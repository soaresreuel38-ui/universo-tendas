import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ContractStatusBadge } from "@/components/contracts/ContractStatusBadge";
import { RentalStatusBadge } from "@/components/rentals/RentalStatusBadge";
import { Icon } from "@/components/ui/icons";
import { DataTable, PageHeader, Section, Stat } from "@/components/ui/primitives";
import { MOVEMENT_LABEL, PAYMENT_METHOD_LABEL } from "@/lib/domain";
import { fmtDateTime, money, seq } from "@/lib/format";
import { requirePermission } from "@/server/auth/session";
import { launchReport, monthLabel, reportData, resolvePeriod, shiftMonth } from "@/server/reports";

export const metadata: Metadata = { title: "Relatórios" };

const PERIODS = [
  { key: "hoje", label: "Hoje" },
  { key: "semana", label: "Semana" },
  { key: "mes", label: "Mês" },
  { key: "personalizado", label: "Personalizado" },
];

function Block({ title, tipo, qs, children }: { title: string; tipo: string; qs: string; children: ReactNode }) {
  return (
    <Section
      title={title}
      padded={false}
      actions={
        <a href={`/api/relatorios/${tipo}?${qs}`} className="inline-flex items-center gap-1 text-sm text-muted underline hover:text-graphite">
          <Icon name="download" className="h-4 w-4" /> CSV/Excel
        </a>
      }
    >
      {children}
    </Section>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ periodo?: string; de?: string; ate?: string; mes?: string }> }) {
  await requirePermission("report.view");
  const sp = await searchParams;
  const period = resolvePeriod(sp.periodo, sp.de, sp.ate, sp.mes);
  const [d, l] = await Promise.all([reportData(period), launchReport(period)]);
  const qs = `periodo=${period.key}&de=${period.from}&ate=${period.to}${period.month ? `&mes=${period.month}` : ""}`;
  const monthHref = (m: string) => `/admin/relatorios?periodo=mes&mes=${m}`;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Relatórios"
        description={`Período: ${period.label}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a href={`/api/relatorios/completo?${qs}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-3 text-sm font-medium text-graphite hover:bg-paper">
              <Icon name="download" className="h-4 w-4" /> Planilha completa (Excel)
            </a>
            <a href={`/api/relatorios/lancamentos-pdf?${qs}`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg bg-ink px-4 text-sm font-medium text-white hover:bg-ink-soft">
              <Icon name="download" className="h-4 w-4" /> Relatório de lançamentos (PDF)
            </a>
          </div>
        }
      />
      {period.month ? (
        <div className="flex flex-wrap items-center gap-2">
          <Link href={monthHref(shiftMonth(period.month, -1))} className="inline-flex h-10 items-center rounded-lg border border-line-strong bg-white px-3 text-sm hover:bg-paper" aria-label="Mês anterior">
            ‹ {monthLabel(shiftMonth(period.month, -1))}
          </Link>
          <span className="px-2 text-base font-semibold text-graphite">{monthLabel(period.month)}</span>
          <Link href={monthHref(shiftMonth(period.month, 1))} className="inline-flex h-10 items-center rounded-lg border border-line-strong bg-white px-3 text-sm hover:bg-paper" aria-label="Próximo mês">
            {monthLabel(shiftMonth(period.month, 1))} ›
          </Link>
          <form className="ml-auto flex items-center gap-2" action="/admin/relatorios">
            <input type="hidden" name="periodo" value="mes" />
            <label className="text-xs text-faint" htmlFor="mes">
              Escolher mês
            </label>
            <input id="mes" type="month" name="mes" defaultValue={period.month} className="h-10 rounded-lg border border-line-strong bg-white px-2 text-sm" />
            <button className="h-10 rounded-md border border-line-strong bg-white px-3 text-sm font-medium">Ver</button>
          </form>
        </div>
      ) : null}
      <form className="flex flex-wrap items-end gap-2">
        <div className="inline-flex overflow-hidden rounded-lg border border-line-strong bg-white text-sm">
          {PERIODS.filter((p) => p.key !== "personalizado").map((p) => (
            <Link key={p.key} href={`/admin/relatorios?periodo=${p.key}`} className={`px-3 py-2 ${period.key === p.key ? "bg-ink text-white" : "hover:bg-paper"}`}>
              {p.label}
            </Link>
          ))}
        </div>
        <input type="hidden" name="periodo" value="personalizado" />
        <label className="text-xs text-faint">
          De
          <input type="date" name="de" defaultValue={period.from} className="mt-0.5 block h-10 rounded-lg border border-line-strong bg-white px-2 text-sm" />
        </label>
        <label className="text-xs text-faint">
          Até
          <input type="date" name="ate" defaultValue={period.to} className="mt-0.5 block h-10 rounded-lg border border-line-strong bg-white px-2 text-sm" />
        </label>
        <button className={`h-10 rounded-md px-4 text-sm font-medium ${period.key === "personalizado" ? "bg-ink text-white" : "border border-line-strong bg-white"}`}>
          Aplicar período
        </button>
      </form>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total geral (lançamentos)" value={money(l.net)} hint={`${l.count} lançamento(s)${l.reversals.length ? ` · ${l.reversals.length} cancelado(s)` : ""}`} tone="accent" />
        <Stat label="Faturamento locações" value={money(d.rentalRevenue)} hint={`${d.rentals.length} locação(ões) com saída no período`} />
        <Stat label="Faturamento vendas" value={money(d.saleRevenue)} hint={`${d.sales.filter((s) => s.status === "CONCLUIDA").length} venda(s)`} tone="ok" />
        <Stat label="Pagamentos recebidos" value={money(d.paymentsTotal)} hint={`${d.payments.length} pagamento(s)`} />
      </div>

      <Section
        title={`Lançamentos do período (${l.count})`}
        padded={false}
        actions={
          <a href={`/api/relatorios/lancamentos-pdf?${qs}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-muted underline hover:text-graphite">
            <Icon name="download" className="h-4 w-4" /> PDF
          </a>
        }
      >
        <DataTable
          rows={l.launches}
          rowKey={(x) => x.key}
          rowHref={(x) => x.href}
          empty="Nenhum lançamento no período."
          columns={[
            { header: "Lançamento", mobile: "title", cell: (x) => <>{x.kind} #{seq(x.number)}{x.canceled ? <span className="ml-1.5 text-xs text-accent">cancelada</span> : null}</> },
            { header: "Data", cell: (x) => fmtDateTime(x.date) },
            { header: "Cliente", cell: (x) => x.customer },
            { header: "Lançado por", cell: (x) => x.by },
            { header: "Valor", align: "right", cell: (x) => <span className={x.canceled ? "text-faint line-through" : ""}>{money(x.valueCents)}</span> },
          ]}
        />
        <dl className="grid gap-1 border-t border-line px-5 py-4 text-sm sm:ml-auto sm:max-w-sm">
          <div className="flex justify-between"><dt className="text-muted">Total lançamentos ({l.count})</dt><dd className="tabular">{money(l.gross)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">Ticket médio</dt><dd className="tabular">{money(l.averageCents)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">Estornos / cancelados ({l.reversals.length})</dt><dd className="tabular">{l.reversalsTotal ? `− ${money(l.reversalsTotal)}` : money(0)}</dd></div>
          <div className="mt-1 flex justify-between border-t border-ink pt-2 font-semibold"><dt className="text-ink">TOTAL GERAL</dt><dd className="tabular text-ink">{money(l.net)}</dd></div>
        </dl>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Block qs={qs} title="Produtos mais alugados" tipo="mais-alugados">
          <DataTable
            rows={d.topRented}
            rowKey={(r) => r.productId}
            rowHref={(r) => `/admin/produtos/${r.productId}`}
            empty="Sem locações no período."
            columns={[
              { header: "Produto", mobile: "title", cell: (r) => r.name },
              { header: "Qtd.", align: "right", cell: (r) => r.qty },
              { header: "Locações", align: "right", cell: (r) => r.rentals },
              { header: "Faturamento", align: "right", cell: (r) => money(r.revenue) },
            ]}
          />
        </Block>
        <Block qs={qs} title="Produtos mais vendidos" tipo="mais-vendidos">
          <DataTable
            rows={d.topSold}
            rowKey={(r) => r.productId}
            rowHref={(r) => `/admin/produtos/${r.productId}`}
            empty="Sem vendas no período."
            columns={[
              { header: "Produto", mobile: "title", cell: (r) => r.name },
              { header: "Qtd.", align: "right", cell: (r) => r.qty },
              { header: "Faturamento", align: "right", cell: (r) => money(r.revenue) },
            ]}
          />
        </Block>
      </div>

      <Block qs={qs} title={`Locações com saída no período (${d.rentals.length})`} tipo="locacoes">
        <DataTable
          rows={d.rentals}
          rowKey={(r) => r.id}
          rowHref={(r) => `/admin/locacoes/${r.id}`}
          empty="Nenhuma locação com saída no período."
          columns={[
            { header: "Locação", mobile: "title", cell: (r) => <>#{seq(r.number)} — {r.eventName}</> },
            { header: "Cliente", cell: (r) => r.customer.name },
            { header: "Saída", cell: (r) => fmtDateTime(r.departureAt) },
            { header: "Status", cell: (r) => <RentalStatusBadge rental={r} /> },
            { header: "Valor", align: "right", cell: (r) => money(r.totalCents) },
          ]}
        />
      </Block>

      <Block qs={qs} title={`Vendas por período (${d.sales.length})`} tipo="vendas">
        <DataTable
          rows={d.sales}
          rowKey={(s) => s.id}
          rowHref={(s) => `/admin/vendas/${s.id}`}
          empty="Nenhuma venda no período."
          columns={[
            { header: "Venda", mobile: "title", cell: (s) => <>#{seq(s.number)} — {s.customer?.name ?? s.customerName ?? "Avulsa"}</> },
            { header: "Data", cell: (s) => fmtDateTime(s.soldAt) },
            { header: "Produtos", cell: (s) => s.items.map((i) => `${i.quantity} ${i.product.name}`).join(", ") },
            { header: "Valor", align: "right", cell: (s) => (s.status === "CANCELADA" ? "Cancelada" : money(s.totalCents)) },
          ]}
        />
      </Block>

      <Block qs={qs} title={`Pagamentos recebidos (${d.payments.length})`} tipo="pagamentos">
        <DataTable
          rows={d.payments}
          rowKey={(p) => p.id}
          rowHref={(p) => (p.rental ? `/admin/locacoes/${p.rental.id}` : p.sale ? `/admin/vendas/${p.sale.id}` : `/admin/relatorios?${qs}`)}
          empty="Nenhum pagamento registrado no período."
          columns={[
            { header: "Referência", mobile: "title", cell: (p) => (p.rental ? `Locação #${seq(p.rental.number)}` : p.sale ? `Venda #${seq(p.sale.number)}` : "—") },
            { header: "Data", cell: (p) => fmtDateTime(p.paidAt) },
            { header: "Cliente", cell: (p) => p.rental?.customer.name ?? p.sale?.customer?.name ?? p.sale?.customerName ?? "—" },
            { header: "Forma", cell: (p) => PAYMENT_METHOD_LABEL[p.method] },
            { header: "Valor", align: "right", cell: (p) => money(p.amountCents) },
          ]}
        />
      </Block>

      <div className="grid gap-4 lg:grid-cols-2">
        <Block qs={qs} title={`Movimentação de estoque (${d.movements.length} registros)`} tipo="movimentacoes">
          <DataTable
            rows={d.movementSummary}
            rowKey={(m) => m.type}
            empty="Nenhuma movimentação no período."
            columns={[
              { header: "Operação", mobile: "title", cell: (m) => m.label },
              { header: "Registros", align: "right", cell: (m) => m.count },
              { header: "Itens", align: "right", cell: (m) => m.qty },
            ]}
          />
        </Block>
        <Block qs={qs} title="Clientes" tipo="clientes">
          <DataTable
            rows={d.customers.slice(0, 15)}
            rowKey={(c) => c.key}
            empty="Sem clientes no período."
            columns={[
              { header: "Cliente", mobile: "title", cell: (c) => c.name },
              { header: "Locações", align: "right", cell: (c) => c.rentals },
              { header: "Compras", align: "right", cell: (c) => c.sales },
              { header: "Total", align: "right", cell: (c) => money(c.total) },
            ]}
          />
        </Block>
        <Block qs={qs} title="Produtos em manutenção (agora)" tipo="manutencao">
          <DataTable
            rows={d.maintenanceOpen}
            rowKey={(m) => m.id}
            empty="Nenhum item em manutenção."
            columns={[
              { header: "Produto", mobile: "title", cell: (m) => `${m.product.name}${m.unit ? ` #${m.unit.code}` : ""}` },
              { header: "Qtd.", align: "right", cell: (m) => m.quantity },
              { header: "Motivo", cell: (m) => m.reason },
              { header: "Desde", cell: (m) => fmtDateTime(m.openedAt) },
            ]}
          />
        </Block>
        <Block qs={qs} title={`Contratos emitidos (${d.contracts.length})`} tipo="contratos">
          <DataTable
            rows={d.contracts}
            rowKey={(c) => c.id}
            empty="Nenhum contrato emitido no período."
            columns={[
              { header: "Contrato", mobile: "title", cell: (c) => <Link href={`/admin/contratos/${c.id}`} className="underline">#{seq(c.number)}</Link> },
              { header: "Cliente", cell: (c) => c.customer.name },
              { header: "Situação", cell: (c) => <ContractStatusBadge contract={c} /> },
              { header: "Assinaturas", align: "right", cell: (c) => `${c.signatures.length}/2` },
            ]}
          />
        </Block>
        <Block qs={qs} title={`Ocorrências de danos (${d.damages.length})`} tipo="danos">
          <DataTable
            rows={d.damages}
            rowKey={(x) => x.id}
            empty="Nenhum dano registrado no período."
            columns={[
              { header: "Produto", mobile: "title", cell: (x) => x.product.name },
              { header: "Tipo", cell: (x) => x.damageType },
              { header: "Qtd.", align: "right", cell: (x) => x.quantity },
              { header: "Locação", cell: (x) => `#${seq(x.rental.number)}` },
              { header: "Responsável", cell: (x) => x.responsible ?? "—" },
            ]}
          />
        </Block>
        <Block qs={qs} title="Produtos perdidos / danificados" tipo="perdas">
          <DataTable
            rows={d.losses}
            rowKey={(m) => m.id}
            empty="Nenhuma perda ou dano no período."
            columns={[
              { header: "Produto", mobile: "title", cell: (m) => m.product.name },
              { header: "Ocorrência", cell: (m) => MOVEMENT_LABEL[m.type] },
              { header: "Qtd.", align: "right", cell: (m) => m.quantity },
              { header: "Data", cell: (m) => fmtDateTime(m.occurredAt) },
            ]}
          />
        </Block>
      </div>
    </div>
  );
}
