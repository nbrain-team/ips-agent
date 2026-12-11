"use client";
import { ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { Landmark, Receipt, Hourglass, Gauge, FileText, Send } from "lucide-react";
import { money, num, pct, change, monthLabel, dateLabel, timeAgo, isStale, AXIS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Delta, Empty, ChartTooltip, BarList, Freshness } from "./ui";

interface Aging { items: number; total: number; buckets: { label: string; amount: number }[] }
interface Receivables {
  as_of: string; synced_at: string | null; ar: Aging | null; ap: Aging | null; dso: number | null;
  cash: { as_of: string; cash: number }[];
  balances: { as_of: string; ar: number; ap: number }[];
  top_ar: { id: string; name: string; total: number; over_90: number; items: number; oldest: string | null }[];
  top_ap: { id: string; name: string; total: number; over_60: number; items: number }[];
  billing: { month: string; net: number; credited: number; invoices: number }[];
  top_billed: { id: string; name: string; net: number }[];
  billed_90: number | null;
}

const AGING_COLORS = ["#465596", "#9AA7E0", "#B45309", "#F28B8F", "#EC1C24"];

function AgingBar({ aging }: { aging: Aging }) {
  return (
    <>
      <div className="ds-stack" style={{ height: 14 }}>
        {aging.buckets.map((b, i) => (
          <span key={b.label} title={`${b.label}: ${money(b.amount)}`} style={{ width: `${aging.total ? (Math.max(0, b.amount) / aging.total) * 100 : 0}%`, background: AGING_COLORS[i] }} />
        ))}
      </div>
      <table className="ds-table" style={{ marginTop: 12 }}>
        <tbody>
          {aging.buckets.map((b, i) => (
            <tr key={b.label}>
              <td><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: AGING_COLORS[i], marginRight: 8 }} />{b.label}</td>
              <td className="num strong">{money(b.amount)}</td>
              <td className="num ds-muted">{pct(aging.total ? b.amount / aging.total : null)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function ReceivablesDashboard() {
  return (
    <DashPage<Receivables> path="/api/dashboards/receivables">
      {(data) => {
        const cashNow = data.cash[data.cash.length - 1];
        const cashPrev = data.cash[data.cash.length - 2];
        const over90 = data.ar ? data.ar.buckets.slice(3).reduce((a, b) => a + b.amount, 0) : null;
        const over60ap = data.ap ? data.ap.buckets.slice(2).reduce((a, b) => a + b.amount, 0) : null;
        const lastBill = data.billing.filter((b) => b.month < data.as_of.slice(0, 7)).pop();

        return (
          <>
            <PageHeader
              eyebrow="SAP S/4HANA"
              title="Cash & Receivables"
              subtitle="Balances from S/4HANA, including the open items and opening balances migrated from B1 on July 31, 2026. Aging is by document date."
              actions={<Freshness items={[{ label: "S/4 sync", value: timeAgo(data.synced_at), stale: isStale(data.synced_at, 3) }]} />}
            />

            <div className="ds-metrics">
              <Metric label="Cash" icon={Landmark} value={money(cashNow?.cash, { compact: true })}
                delta={cashPrev ? <Delta value={change(cashNow?.cash, cashPrev.cash)} suffix={`since ${dateLabel(cashPrev.as_of)}`} /> : null} />
              <Metric label="Open receivables" icon={Receipt} value={money(data.ar?.total, { compact: true })} sub={`${num(data.ar?.items)} open items`} />
              <Metric label="Receivables over 90 days" icon={Hourglass} value={money(over90, { compact: true })}
                sub={`${pct(data.ar?.total ? (over90 || 0) / data.ar.total : null)} of open AR`} tone={data.ar?.total && (over90 || 0) / data.ar.total > 0.2 ? "warn" : ""} />
              <Metric label="Days sales outstanding" icon={Gauge} value={data.dso != null ? `${data.dso} days` : "—"} sub="open AR ÷ last 90 days billed" />
              <Metric label="Open payables" icon={FileText} value={money(data.ap?.total, { compact: true })} sub={`${money(over60ap, { compact: true })} over 60 days`} />
              <Metric label="Billed · last 90 days" icon={Send} value={money(data.billed_90, { compact: true })}
                sub={lastBill ? `${monthLabel(lastBill.month)}: ${money(lastBill.net, { compact: true })}` : null} />
            </div>

            <div className="ds-grid cols-2">
              <Card title="Cash at month end" subtitle="Accounts 100000–100299, including 100050 checks out">
                <div className="ds-chart">
                  <ResponsiveContainer>
                    <LineChart data={data.cash} margin={{ top: 6, right: 8, left: -6, bottom: 0 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="as_of" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} />
                      <YAxis tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={60} domain={["auto", "auto"]} />
                      <Tooltip content={<ChartTooltip format={(v) => money(v)} labelFormat={(d) => dateLabel(String(d), { year: true })} />} />
                      <Line dataKey="cash" name="Cash" stroke="#EC1C24" strokeWidth={2.2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card title="Receivables and payables at month end" subtitle="Open items as of each date">
                <div className="ds-chart">
                  <ResponsiveContainer>
                    <BarChart data={data.balances} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="as_of" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} />
                      <YAxis tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={60} />
                      <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => money(v)} labelFormat={(d) => dateLabel(String(d), { year: true })} />} />
                      <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="ar" name="Receivables" fill="#465596" maxBarSize={28} radius={[3, 3, 0, 0]} />
                      <Bar dataKey="ap" name="Payables" fill="#4C4C4C" maxBarSize={28} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>

            <div className="ds-grid cols-2">
              <Card title="Receivables aging" subtitle={`${money(data.ar?.total)} open`}>
                {data.ar ? <AgingBar aging={data.ar} /> : <Empty>No open receivables.</Empty>}
              </Card>
              <Card title="Payables aging" subtitle={`${money(data.ap?.total)} open`}>
                {data.ap ? <AgingBar aging={data.ap} /> : <Empty>No open payables.</Empty>}
              </Card>
            </div>

            <Card title="Who owes us the most" subtitle="Open receivables by customer" flush>
              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th className="num">Open</th>
                      <th className="num">Over 90 days</th>
                      <th className="num">% over 90</th>
                      <th className="num">Items</th>
                      <th className="num">Oldest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.top_ar.map((c) => {
                      const share = c.total ? c.over_90 / c.total : 0;
                      return (
                        <tr key={c.id}>
                          <td className="strong">{c.name}</td>
                          <td className="num">{money(c.total)}</td>
                          <td className={`num ${share > 0.25 ? "ds-bad" : ""}`}>{money(c.over_90)}</td>
                          <td className="num">
                            <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                              <div className={`ds-progress ${share > 0.25 ? "bad" : share > 0.1 ? "warn" : "good"}`} style={{ width: 70 }}><span style={{ width: `${share * 100}%` }} /></div>
                              {pct(share)}
                            </div>
                          </td>
                          <td className="num">{num(c.items)}</td>
                          <td className="num ds-muted">{dateLabel(c.oldest, { year: true })}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="ds-grid main-side">
              <Card title="Net billing by month" subtitle="S/4HANA invoices (F2) less credit memos (G2), cancelled and temporary documents excluded">
                <div className="ds-chart">
                  <ResponsiveContainer>
                    <BarChart data={data.billing} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="month" tickFormatter={(m) => monthLabel(m)} tick={AXIS} axisLine={false} tickLine={false} />
                      <YAxis tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={60} />
                      <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v, key) => (key === "invoices" ? num(v) : money(v))} labelFormat={(m) => monthLabel(String(m), { year: true })} />} />
                      <Bar dataKey="net" name="Net billed" fill="#EC1C24" maxBarSize={40} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card title="Top billed customers" subtitle="Net billed, last 90 days">
                {data.top_billed.length ? (
                  <BarList items={data.top_billed.map((c) => ({ label: c.name, value: c.net }))} format={(v) => money(v, { compact: true })} />
                ) : <Empty>No billing in the last 90 days.</Empty>}
              </Card>
            </div>

            <Card title="Largest open payables" subtitle="Open payables by vendor" flush>
              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead>
                    <tr><th>Vendor</th><th className="num">Open</th><th className="num">Over 60 days</th><th className="num">Items</th></tr>
                  </thead>
                  <tbody>
                    {data.top_ap.map((v) => (
                      <tr key={v.id}>
                        <td className="strong">{v.name}</td>
                        <td className="num">{money(v.total)}</td>
                        <td className={`num ${v.over_60 > 0 ? "ds-warn" : ""}`}>{money(v.over_60)}</td>
                        <td className="num">{num(v.items)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        );
      }}
    </DashPage>
  );
}
