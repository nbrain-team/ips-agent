"use client";
import { useState } from "react";
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Cell, LineChart } from "recharts";
import { DollarSign, TrendingUp, Percent, CalendarClock, Wallet, BarChart3 } from "lucide-react";
import { money, pct, change, monthLabel, dateLabel, AXIS, DIVISION_COLORS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Delta, Banner, Empty, ChartTooltip, Sparkline, BarList } from "./ui";

interface Trend { month: string; revenue: number; expenses: number; net: number; margin: number | null; partial: boolean }
interface ProfitCenter {
  id: string; name: string; division: string; location: string | null; revenue: number; revenue_prev: number; expenses: number;
  net: number; margin: number | null; margin_3mo: number | null; trend: (number | null)[];
}
interface Financials {
  months: string[]; report_month: string; prev_month: string; current_month: string;
  partial_month: { month: string; revenue: number } | null;
  kpis: { revenue: number; revenue_prev: number; expenses: number; net: number; margin: number | null; margin_prev: number | null; revenue_ytd: number; revenue_mtd: number; mtd_through: string | null };
  trend: Trend[];
  divisions: { division: string; name: string; revenue: number; expenses: number; net: number; margin: number | null }[];
  profit_centers: ProfitCenter[];
  top_expenses: { account: string; name: string; amount: number }[];
}

type View = "dollars" | "percent";

export default function FinancialsDashboard() {
  const [view, setView] = useState<View>("dollars");
  const pctView = view === "percent";

  return (
    <DashPage<Financials> path="/api/dashboards/financials">
      {(data) => {
        const k = data.kpis;
        const lm = monthLabel(data.report_month);
        const earning = data.profit_centers.filter((p) => p.revenue > 0);
        const totalRev = earning.reduce((a, p) => a + p.revenue, 0);
        const expenseRatio = k.revenue ? k.expenses / k.revenue : null;
        const totalExp = data.top_expenses.reduce((a, e) => a + e.amount, 0);

        return (
          <>
            <PageHeader
              eyebrow="SAP Business One + S/4HANA"
              title="Financials"
              subtitle={`${monthLabel(data.report_month, { year: true })} is the latest closed month. Ledger postings through ${dateLabel(k.mtd_through)}. Profit-center results are revenue minus expense accounts for that division and location, closing entries excluded.`}
              actions={(
                <div className="ds-chip-row" role="group" aria-label="Show figures as">
                  <button type="button" className={`ds-chip ${!pctView ? "active" : ""}`} onClick={() => setView("dollars")}><DollarSign size={13} />Dollars</button>
                  <button type="button" className={`ds-chip ${pctView ? "active" : ""}`} onClick={() => setView("percent")}><Percent size={13} />Percentages</button>
                </div>
              )}
            />

            {data.partial_month && (
              <Banner tone="warn">
                {monthLabel(data.partial_month.month, { year: true })} is still being posted ({pctView ? "revenue so far is well below a typical month" : `${money(data.partial_month.revenue, { compact: true })} of revenue so far`}), so headline figures use {lm}. It shows faded in the trend.
              </Banner>
            )}
            {pctView && <Banner>Percentage view: dollar amounts are hidden on this page. Shares, growth and margins are calculated from the same ledger figures.</Banner>}

            <div className="ds-metrics">
              {pctView ? (
                <>
                  <Metric label={`Revenue growth · ${lm}`} icon={TrendingUp} value={pct(change(k.revenue, k.revenue_prev), 1)} sub={`vs ${monthLabel(data.prev_month)}`} tone={(change(k.revenue, k.revenue_prev) || 0) < 0 ? "warn" : ""} />
                  <Metric label={`Net margin · ${lm}`} icon={Percent} value={pct(k.margin, 1)} delta={k.margin != null && k.margin_prev != null ? <Delta value={k.margin - k.margin_prev} points suffix={`vs ${monthLabel(data.prev_month)}`} /> : null} />
                  <Metric label={`Expense ratio · ${lm}`} icon={Wallet} value={pct(expenseRatio, 1)} sub="expenses ÷ revenue" />
                  <Metric label="Largest division share" icon={BarChart3} value={pct(data.divisions[0] && totalRev ? data.divisions[0].revenue / totalRev : null)} sub={data.divisions[0]?.name} />
                </>
              ) : (
                <>
                  <Metric label={`Revenue · ${lm}`} icon={DollarSign} value={money(k.revenue, { compact: true })} delta={<Delta value={change(k.revenue, k.revenue_prev)} suffix={`vs ${monthLabel(data.prev_month)}`} />} />
                  <Metric label={`Expenses · ${lm}`} icon={Wallet} value={money(k.expenses, { compact: true })} sub={`${pct(expenseRatio)} of revenue`} />
                  <Metric label={`Net income · ${lm}`} icon={TrendingUp} value={money(k.net, { compact: true })} tone={k.net < 0 ? "bad" : ""}
                    delta={k.margin != null && k.margin_prev != null ? <Delta value={k.margin - k.margin_prev} points suffix="margin vs prior" /> : null} sub={`${pct(k.margin, 1)} margin`} />
                  <Metric label={`Revenue ${data.report_month.slice(0, 4)} to date`} icon={BarChart3} value={money(k.revenue_ytd, { compact: true })} sub={`through ${lm}`} />
                  <Metric label={`${monthLabel(data.current_month)} to date`} icon={CalendarClock} value={money(k.revenue_mtd, { compact: true })} sub="still posting; not comparable" />
                </>
              )}
            </div>

            <Card title={pctView ? "Net margin by month" : "Revenue, expenses and net margin"} subtitle="Last 14 months. Faded months are still being posted.">
              <div className="ds-chart tall">
                <ResponsiveContainer>
                  {pctView ? (
                    <LineChart data={data.trend.filter((t) => !t.partial)} margin={{ top: 6, right: 8, left: -6, bottom: 0 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="month" tickFormatter={(m) => monthLabel(m)} tick={AXIS} axisLine={false} tickLine={false} />
                      <YAxis tickFormatter={(v) => pct(v)} tick={AXIS} axisLine={false} tickLine={false} width={44} />
                      <Tooltip content={<ChartTooltip format={(v) => pct(v, 1)} labelFormat={(m) => monthLabel(String(m), { year: true })} />} />
                      <Line dataKey="margin" name="Net margin" stroke="#EC1C24" strokeWidth={2.2} dot={{ r: 3 }} />
                    </LineChart>
                  ) : (
                    <ComposedChart data={data.trend} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="month" tickFormatter={(m) => monthLabel(m)} tick={AXIS} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="l" tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={60} />
                      <YAxis yAxisId="r" orientation="right" tickFormatter={(v) => pct(v)} tick={AXIS} axisLine={false} tickLine={false} width={42} domain={[0, "auto"]} />
                      <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v, key) => (key === "margin" ? pct(v, 1) : money(v))} labelFormat={(m) => monthLabel(String(m), { year: true })} />} />
                      <Bar yAxisId="l" dataKey="revenue" name="Revenue" maxBarSize={26} radius={[3, 3, 0, 0]}>
                        {data.trend.map((t) => <Cell key={t.month} fill="#EC1C24" fillOpacity={t.partial ? 0.3 : 1} />)}
                      </Bar>
                      <Bar yAxisId="l" dataKey="expenses" name="Expenses" maxBarSize={26} radius={[3, 3, 0, 0]}>
                        {data.trend.map((t) => <Cell key={t.month} fill="#4C4C4C" fillOpacity={t.partial ? 0.25 : 0.75} />)}
                      </Bar>
                      <Line yAxisId="r" dataKey={(t: Trend) => (t.partial ? null : t.margin)} name="Net margin" stroke="#465596" strokeWidth={2} dot={{ r: 2.5 }} />
                    </ComposedChart>
                  )}
                </ResponsiveContainer>
              </div>
              {!pctView && (
                <div className="ds-legend">
                  <span><i style={{ background: "#EC1C24" }} />Revenue</span>
                  <span><i style={{ background: "#4C4C4C" }} />Expenses</span>
                  <span><i style={{ background: "#465596" }} />Net margin</span>
                </div>
              )}
            </Card>

            <Card title={`Profit centers · ${monthLabel(data.report_month, { year: true })}`} subtitle="Division + location, e.g. Electrical · Hobbs is 100HOB. Overhead and corporate centers carry costs only." flush>
              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Profit center</th>
                      {pctView ? <th className="num">Share of revenue</th> : <th className="num">Revenue</th>}
                      <th className="num">vs {monthLabel(data.prev_month)}</th>
                      {!pctView && <th className="num">Expenses</th>}
                      {!pctView && <th className="num">Net</th>}
                      {pctView && <th className="num">Expense ratio</th>}
                      <th className="num">Margin</th>
                      <th className="num">3-mo margin</th>
                      <th>12-mo revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.profit_centers.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div className="strong" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ width: 8, height: 8, borderRadius: 2, background: DIVISION_COLORS[p.division] || "#A3A3A3", display: "inline-block" }} />
                            {p.name}
                          </div>
                          <div className="ds-muted" style={{ fontSize: 11.5 }}>{p.id}</div>
                        </td>
                        <td className="num">{pctView ? (p.revenue > 0 && totalRev ? pct(p.revenue / totalRev, 1) : "—") : money(p.revenue)}</td>
                        <td className="num"><Delta value={change(p.revenue, p.revenue_prev)} suffix="" /></td>
                        {!pctView && <td className="num">{money(p.expenses)}</td>}
                        {!pctView && <td className={`num ${p.net < 0 ? "ds-bad" : ""}`}>{money(p.net)}</td>}
                        {pctView && <td className="num">{p.revenue > 0 ? pct(p.expenses / p.revenue, 1) : "—"}</td>}
                        <td className={`num ${p.margin != null && p.margin < 0 ? "ds-bad" : ""}`}>{pct(p.margin, 1)}</td>
                        <td className={`num ${p.margin_3mo != null && p.margin_3mo < 0 ? "ds-bad" : ""}`}>{pct(p.margin_3mo, 1)}</td>
                        <td><Sparkline values={p.trend} color={DIVISION_COLORS[p.division] || "#465596"} /></td>
                      </tr>
                    ))}
                  </tbody>
                  {!pctView && (
                    <tfoot>
                      <tr>
                        <td>All of IPS</td>
                        <td className="num">{money(k.revenue)}</td>
                        <td className="num"><Delta value={change(k.revenue, k.revenue_prev)} suffix="" /></td>
                        <td className="num">{money(k.expenses)}</td>
                        <td className={`num ${k.net < 0 ? "ds-bad" : ""}`}>{money(k.net)}</td>
                        <td className="num">{pct(k.margin, 1)}</td>
                        <td className="num" />
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </Card>

            <div className="ds-grid cols-2">
              <Card title={`Division margins · ${lm}`} subtitle="Revenue-earning divisions">
                {data.divisions.filter((d) => d.revenue > 0).length ? (
                  <div className="ds-bar-list">
                    {data.divisions.filter((d) => d.revenue > 0).map((d) => (
                      <div key={d.division} className="ds-bar-item">
                        <span>{d.name}</span>
                        <span className="val">{pct(d.margin, 1)}<small>{pctView ? `${pct(totalRev ? d.revenue / totalRev : null)} of revenue` : money(d.net, { compact: true })}</small></span>
                        <div className="track"><span style={{ width: `${Math.max(0, Math.min(1, (d.margin || 0) / 0.5)) * 100}%`, background: DIVISION_COLORS[d.division] || "#465596" }} /></div>
                      </div>
                    ))}
                  </div>
                ) : <Empty>No division revenue for this month.</Empty>}
              </Card>
              <Card title={`Largest expense accounts · ${lm}`} subtitle="All of IPS, by GL account">
                {data.top_expenses.length ? (
                  <BarList
                    items={data.top_expenses.map((e) => ({ label: `${e.account} · ${e.name || ""}`, value: e.amount }))}
                    format={(v) => (pctView ? pct(k.expenses ? v / k.expenses : null, 1) : money(v, { compact: true }))}
                    limit={10}
                    tone="red"
                  />
                ) : <Empty>No expense postings for this month.</Empty>}
                {pctView && totalExp > 0 && <p className="ds-muted" style={{ fontSize: 12, marginTop: 10 }}>Shown as a share of total expenses.</p>}
              </Card>
            </div>
          </>
        );
      }}
    </DashPage>
  );
}
