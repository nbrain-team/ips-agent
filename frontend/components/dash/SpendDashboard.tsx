"use client";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from "recharts";
import { CreditCard, CalendarRange, CalendarCheck, ReceiptText, Clock3 } from "lucide-react";
import { money, num, change, monthLabel, dateLabel, timeAgo, isStale, AXIS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Delta, Empty, ChartTooltip, BarList, Freshness } from "./ui";

interface Spend {
  synced_at: string | null; pending: number; current_month: string; last_month: string;
  mtd: number; prior_mtd: number; last_month_total: number;
  monthly: { month: string; amount: number; transactions: number; partial: boolean }[];
  departments: { name: string; this_month: number; last_month: number }[];
  categories: { name: string; amount: number; n: number }[];
  merchants: { name: string; amount: number; n: number }[];
  cardholders: { name: string; department: string | null; amount: number; n: number }[];
  missing_receipts: { n: number; amount: number; largest: { date: string; merchant: string | null; holder: string; amount: number }[] };
}

export default function SpendDashboard() {
  return (
    <DashPage<Spend> path="/api/dashboards/spend">
      {(data) => {
        const cm = monthLabel(data.current_month);
        const lm = monthLabel(data.last_month);
        return (
          <>
            <PageHeader
              eyebrow="Ramp"
              title="Card Spend"
              subtitle="Corporate card transactions from Ramp by month, department, category, merchant and cardholder."
              actions={<Freshness items={[{ label: "Ramp sync", value: timeAgo(data.synced_at), stale: isStale(data.synced_at, 26) }]} />}
            />

            <div className="ds-metrics">
              <Metric label={`${cm} to date`} icon={CreditCard} value={money(data.mtd, { compact: true })}
                delta={<Delta value={change(data.mtd, data.prior_mtd)} invert suffix={`vs same days of ${lm}`} />} />
              <Metric label={`${lm} total`} icon={CalendarCheck} value={money(data.last_month_total, { compact: true })} />
              <Metric label="Average month" icon={CalendarRange}
                value={money(avg(data.monthly.filter((m) => !m.partial).map((m) => m.amount)), { compact: true })} sub="last 12 full months" />
              <Metric label="Missing receipts · 60 days" icon={ReceiptText} value={num(data.missing_receipts.n)} sub={money(data.missing_receipts.amount, { compact: true })}
                tone={data.missing_receipts.n > 50 ? "warn" : ""} />
              <Metric label="Pending transactions" icon={Clock3} value={num(data.pending)} />
            </div>

            <div className="ds-grid main-side">
              <Card title="Spend by month" subtitle={`Last 13 months · ${cm} is month to date`}>
                <div className="ds-chart">
                  <ResponsiveContainer>
                    <BarChart data={data.monthly} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="month" tickFormatter={(m) => monthLabel(m)} tick={AXIS} axisLine={false} tickLine={false} />
                      <YAxis tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={56} />
                      <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v, k) => (k === "transactions" ? num(v) : money(v))} labelFormat={(m) => monthLabel(String(m), { year: true })} />} />
                      <Bar dataKey="amount" name="Spend" maxBarSize={36} radius={[3, 3, 0, 0]}>
                        {data.monthly.map((m) => <Cell key={m.month} fill="#EC1C24" fillOpacity={m.partial ? 0.35 : 1} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card title="Top categories" subtitle="Last 90 days">
                {data.categories.length ? <BarList items={data.categories.map((c) => ({ label: c.name, value: c.amount }))} format={(v) => money(v, { compact: true })} /> : <Empty>No spend.</Empty>}
              </Card>
            </div>

            <Card title="Spend by department" subtitle={`${cm} to date compared with all of ${lm}`} flush>
              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead><tr><th>Department</th><th className="num">{cm} to date</th><th className="num">{lm}</th></tr></thead>
                  <tbody>
                    {data.departments.map((d) => (
                      <tr key={d.name}>
                        <td className="strong">{d.name}</td>
                        <td className="num">{money(d.this_month)}</td>
                        <td className="num">{money(d.last_month)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="ds-grid cols-2">
              <Card title="Top merchants" subtitle="Last 90 days">
                <BarList items={data.merchants.map((m) => ({ label: m.name, value: m.amount, note: `${num(m.n)} txns` }))} format={(v) => money(v, { compact: true })} limit={12} />
              </Card>
              <Card title="Top cardholders" subtitle="Last 90 days" flush>
                <table className="ds-table">
                  <thead><tr><th>Cardholder</th><th>Department</th><th className="num">Spend</th><th className="num">Txns</th></tr></thead>
                  <tbody>
                    {data.cardholders.map((c) => (
                      <tr key={c.name}>
                        <td className="strong">{c.name}</td>
                        <td>{c.department || <span className="ds-muted">—</span>}</td>
                        <td className="num">{money(c.amount)}</td>
                        <td className="num">{num(c.n)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>

            <Card title="Largest charges without a receipt" subtitle="$250 and over, last 60 days" flush>
              {data.missing_receipts.largest.length ? (
                <div className="ds-table-wrap">
                  <table className="ds-table">
                    <thead><tr><th>Date</th><th>Merchant</th><th>Cardholder</th><th className="num">Amount</th></tr></thead>
                    <tbody>
                      {data.missing_receipts.largest.map((r, i) => (
                        <tr key={`${r.date}-${i}`}>
                          <td>{dateLabel(r.date, { year: true })}</td>
                          <td className="strong">{r.merchant || "Unknown"}</td>
                          <td>{r.holder}</td>
                          <td className="num">{money(r.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty>No large charges are missing a receipt.</Empty>}
            </Card>
          </>
        );
      }}
    </DashPage>
  );
}

function avg(values: number[]) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}
