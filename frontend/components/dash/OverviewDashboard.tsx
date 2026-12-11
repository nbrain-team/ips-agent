"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, LineChart, Cell,
} from "recharts";
import {
  DollarSign, Percent, Landmark, Receipt, ClipboardCheck, AlertTriangle, Users, Clock, Truck, ShieldCheck, CreditCard, MessagesSquare, Sparkles, ArrowRight,
} from "lucide-react";
import { money, num, pct, change, monthLabel, dateLabel, timeAgo, isStale, AXIS, DIVISION_COLORS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Delta, Banner, Empty, Freshness, ChartTooltip, BarList, SectionTitle } from "./ui";

interface Trend { month: string; revenue: number; expenses: number; net: number; margin: number | null; partial: boolean }
interface Division { division: string; name: string; revenue: number; expenses: number; net: number; margin: number | null }
interface Check { check: string; label: string; pass: number; warning: number; fail: number; pass_rate: number | null }

interface Overview {
  financials: null | {
    report_month: string; prev_month: string; partial_month: { month: string; revenue: number } | null;
    kpis: { revenue: number; revenue_prev: number; net: number; margin: number | null; margin_prev: number | null; revenue_ytd: number };
    trend: Trend[]; divisions: Division[];
  };
  balances: null | { cash: number | null; cash_as_of: string | null; cash_trend: { as_of: string; cash: number }[]; ar: number | null; ar_over_90: number | null; ap: number | null; dso: number | null };
  field: null | { tickets_30d: number; value_30d: number; approved_30d: number; awaiting: number; awaiting_over_14d: number; daily: { day: string; tickets: number; value: number }[] };
  billing: null | { exceptions_open: number; exceptions_high: number; checks: Check[] };
  workforce: null | { headcount: number; hires_90d: number; terms_90d: number; divisions: { code: string; name: string; headcount: number }[]; ot_share: number | null; hours_30d: number | null };
  fleet: null | { vehicles: number; in_service: number; availability: number | null; down: number; inspection_coverage: number | null };
  motive: null | { miles_30d: number; vehicles_30d: number };
  kpa: null | { jsas_7d: number; jsas_30d: number };
  spend: null | { mtd: number; prior_mtd: number; last_month_total: number; missing_receipts: number; current_month: string };
  meetings: null | { meetings_30d: number; actions_30d: number; recent: { id: number; title: string; date: string; action_count: number; account: string | null }[] };
  freshness: { label: string; value: string | null; kind: "date" | "time" }[];
}

export default function OverviewDashboard() {
  const router = useRouter();
  const go = (path: string) => () => router.push(path);

  return (
    <DashPage<Overview> path="/api/dashboards/overview">
      {(data) => {
        const { financials: fin, balances: bal, field, billing, workforce: wf, fleet, motive, kpa, spend, meetings } = data;
        const any = fin || bal || field || billing || wf || fleet || motive || kpa || spend || meetings;
        if (!any) {
          return (
            <>
              <PageHeader eyebrow="IPS, Inc." title="Company overview" />
              <Card>
                <div className="ds-empty-state">
                  <ShieldCheck size={22} />
                  <h3>No data sources on your account yet</h3>
                  <p>Dashboards appear here as an admin grants you data sources in User management. You can still ask the Brain about IPS policies, procedures and the knowledge base.</p>
                  <Link href="/ai-chat" className="ds-btn"><Sparkles size={14} /> Ask the Brain</Link>
                </div>
              </Card>
            </>
          );
        }

        return (
          <>
            <PageHeader
              eyebrow="IPS, Inc."
              title="Company overview"
              subtitle={`A snapshot across every system you have access to.${fin ? ` Financials are for ${monthLabel(fin.report_month, { year: true })}, the latest closed month.` : ""}`}
              actions={(
                <Freshness items={data.freshness.map((f) => ({
                  label: f.label,
                  value: f.kind === "date" ? dateLabel(f.value) : timeAgo(f.value),
                  stale: f.kind === "time" && isStale(f.value, 30),
                }))}
                />
              )}
            />

            {fin?.partial_month && (
              <Banner tone="warn">
                {monthLabel(fin.partial_month.month, { year: true })} is still being posted in SAP ({money(fin.partial_month.revenue, { compact: true })} of revenue so far), so the headline figures use {monthLabel(fin.report_month)}.
              </Banner>
            )}

            <div className="ds-metrics">
              {fin && (
                <Metric label={`Revenue · ${monthLabel(fin.report_month)}`} icon={DollarSign} value={money(fin.kpis.revenue, { compact: true })}
                  delta={<Delta value={change(fin.kpis.revenue, fin.kpis.revenue_prev)} suffix={`vs ${monthLabel(fin.prev_month)}`} />}
                  onClick={go("/dashboards/financials")} />
              )}
              {fin && (
                <Metric label={`Net margin · ${monthLabel(fin.report_month)}`} icon={Percent} value={pct(fin.kpis.margin, 1)}
                  tone={fin.kpis.margin != null && fin.kpis.margin < 0 ? "bad" : ""}
                  delta={fin.kpis.margin != null && fin.kpis.margin_prev != null ? <Delta value={fin.kpis.margin - fin.kpis.margin_prev} points suffix={`vs ${monthLabel(fin.prev_month)}`} /> : null}
                  onClick={go("/dashboards/financials")} />
              )}
              {bal && (
                <Metric label="Cash" icon={Landmark} value={money(bal.cash, { compact: true })} sub={bal.cash_as_of ? `as of ${dateLabel(bal.cash_as_of)}` : null}
                  onClick={go("/dashboards/receivables")} />
              )}
              {bal && (
                <Metric label="Open receivables" icon={Receipt} value={money(bal.ar, { compact: true })}
                  sub={`${bal.ar ? pct((bal.ar_over_90 || 0) / bal.ar) : "—"} over 90 days${bal.dso ? ` · ${bal.dso} DSO` : ""}`}
                  onClick={go("/dashboards/receivables")} />
              )}
              {field && (
                <Metric label="Field tickets · 30 days" icon={ClipboardCheck} value={money(field.value_30d, { compact: true })}
                  sub={`${num(field.tickets_30d)} tickets · ${num(field.awaiting)} awaiting approval`}
                  tone={field.awaiting_over_14d > 500 ? "warn" : ""}
                  onClick={go("/dashboards/field-ops")} />
              )}
              {billing && (
                <Metric label="Open billing exceptions" icon={AlertTriangle} value={num(billing.exceptions_open)}
                  sub={`${num(billing.exceptions_high)} high priority`} tone={billing.exceptions_high > 0 ? "warn" : ""}
                  onClick={go("/dashboards/field-ops")} />
              )}
              {wf && (
                <Metric label="Active employees" icon={Users} value={num(wf.headcount)}
                  sub={`+${wf.hires_90d} hired · −${wf.terms_90d} left (3 months)`}
                  onClick={go("/dashboards/workforce")} />
              )}
              {wf?.ot_share != null && (
                <Metric label="Overtime share · 30 days" icon={Clock} value={pct(wf.ot_share)}
                  sub={`of ${num(wf.hours_30d)} regular + OT hours`} tone={wf.ot_share > 0.35 ? "warn" : ""}
                  onClick={go("/dashboards/workforce")} />
              )}
              {fleet && (
                <Metric label="Fleet in service" icon={Truck} value={pct(fleet.availability)}
                  sub={`${num(fleet.in_service)} of ${num(fleet.vehicles)} · ${fleet.down} down or in shop`}
                  onClick={go("/dashboards/fleet")} />
              )}
              {kpa && (
                <Metric label="JSAs · last 7 days" icon={ShieldCheck} value={num(kpa.jsas_7d)} sub={`${num(kpa.jsas_30d)} in 30 days`}
                  onClick={go("/dashboards/fleet")} />
              )}
              {!kpa && motive && (
                <Metric label="Miles driven · 30 days" icon={Truck} value={num(motive.miles_30d, { compact: true })} sub={`${motive.vehicles_30d} vehicles`}
                  onClick={go("/dashboards/fleet")} />
              )}
              {spend && (
                <Metric label={`Card spend · ${monthLabel(spend.current_month)} to date`} icon={CreditCard} value={money(spend.mtd, { compact: true })}
                  delta={<Delta value={change(spend.mtd, spend.prior_mtd)} invert suffix="vs same point last month" />}
                  onClick={go("/dashboards/spend")} />
              )}
              {meetings && (
                <Metric label="Meetings · 30 days" icon={MessagesSquare} value={num(meetings.meetings_30d)} sub={`${num(meetings.actions_30d)} action items`}
                  onClick={go("/dashboards/meetings")} />
              )}
            </div>

            {fin && (
              <div className="ds-grid main-side">
                <Card title="Revenue and net margin" subtitle="SAP B1 through July 2026, S/4HANA from August. Faded bars are months still being posted.">
                  <div className="ds-chart">
                    <ResponsiveContainer>
                      <ComposedChart data={fin.trend} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                        <CartesianGrid vertical={false} />
                        <XAxis dataKey="month" tickFormatter={(m) => monthLabel(m)} tick={AXIS} axisLine={false} tickLine={false} />
                        <YAxis yAxisId="l" tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={60} />
                        <YAxis yAxisId="r" orientation="right" tickFormatter={(v) => pct(v)} tick={AXIS} axisLine={false} tickLine={false} width={42} domain={[0, "auto"]} />
                        <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v, k) => (k === "margin" ? pct(v, 1) : money(v))} labelFormat={(m) => monthLabel(String(m), { year: true })} />} />
                        <Bar yAxisId="l" dataKey="revenue" name="Revenue" maxBarSize={30} radius={[3, 3, 0, 0]}>
                          {fin.trend.map((t) => <Cell key={t.month} fill="#EC1C24" fillOpacity={t.partial ? 0.3 : 1} />)}
                        </Bar>
                        <Line yAxisId="r" dataKey={(t: Trend) => (t.partial ? null : t.margin)} name="Net margin" stroke="#465596" strokeWidth={2} dot={{ r: 2.5 }} connectNulls={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="ds-legend"><span><i style={{ background: "#EC1C24" }} />Revenue</span><span><i style={{ background: "#465596" }} />Net margin</span></div>
                </Card>
                <Card title={`Division margins · ${monthLabel(fin.report_month)}`} subtitle="Revenue minus expense accounts per division, closing entries excluded"
                  actions={<Link href="/dashboards/financials" className="ds-btn ghost small">Detail <ArrowRight size={13} /></Link>}>
                  {fin.divisions.length ? (
                    <div className="ds-bar-list">
                      {fin.divisions.map((d) => (
                        <div key={d.division} className="ds-bar-item">
                          <span>{d.name}</span>
                          <span className="val">{pct(d.margin, 1)}<small>{money(d.revenue, { compact: true })} revenue</small></span>
                          <div className="track"><span style={{ width: `${Math.max(0, Math.min(1, (d.margin || 0) / 0.5)) * 100}%`, background: DIVISION_COLORS[d.division] || "#465596" }} /></div>
                        </div>
                      ))}
                    </div>
                  ) : <Empty>No division revenue posted for this month.</Empty>}
                </Card>
              </div>
            )}

            {(field || billing) && (
              <div className="ds-grid main-side">
                {field && (
                  <Card title="Field tickets per day" subtitle="FieldVu ticket value by work date, last 30 days"
                    actions={<Link href="/dashboards/field-ops" className="ds-btn ghost small">Detail <ArrowRight size={13} /></Link>}>
                    <div className="ds-chart short">
                      <ResponsiveContainer>
                        <BarChart data={field.daily} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                          <CartesianGrid vertical={false} />
                          <XAxis dataKey="day" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} minTickGap={24} />
                          <YAxis tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={56} />
                          <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v, k) => (k === "value" ? money(v) : num(v))} labelFormat={(d) => dateLabel(String(d), { weekday: true })} />} />
                          <Bar dataKey="value" name="Ticket value" fill="#465596" maxBarSize={16} radius={[2, 2, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}
                {billing && (
                  <Card title="Ticket verification · 30 days" subtitle="Billing platform checks that passed, of tickets checked">
                    <div className="ds-bar-list">
                      {billing.checks.map((c) => (
                        <div key={c.check} className="ds-bar-item">
                          <span>{c.label}</span>
                          <span className="val">{pct(c.pass_rate)}<small>{num(c.fail)} failed</small></span>
                          <div className="track"><span style={{ width: `${(c.pass_rate || 0) * 100}%`, background: (c.pass_rate || 0) >= 0.9 ? "var(--good)" : (c.pass_rate || 0) >= 0.6 ? "var(--warn)" : "var(--ds-red)" }} /></div>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </div>
            )}

            {(bal || wf) && (
              <div className="ds-grid cols-2">
                {bal && (
                  <Card title="Cash balance" subtitle="Month-end cash in S/4HANA (accounts 100000–100299)">
                    <div className="ds-chart short">
                      <ResponsiveContainer>
                        <LineChart data={bal.cash_trend} margin={{ top: 6, right: 8, left: -6, bottom: 0 }}>
                          <CartesianGrid vertical={false} />
                          <XAxis dataKey="as_of" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} />
                          <YAxis tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={60} domain={["auto", "auto"]} />
                          <Tooltip content={<ChartTooltip format={(v) => money(v)} labelFormat={(d) => dateLabel(String(d), { year: true })} />} />
                          <Line dataKey="cash" name="Cash" stroke="#EC1C24" strokeWidth={2.2} dot={{ r: 3 }} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}
                {wf && (
                  <Card title="People by division" subtitle="Active employees in Paycom"
                    actions={<Link href="/dashboards/workforce" className="ds-btn ghost small">Detail <ArrowRight size={13} /></Link>}>
                    <BarList items={wf.divisions.map((d) => ({ label: d.name, value: d.headcount }))} format={(v) => num(v)} limit={8} />
                  </Card>
                )}
              </div>
            )}

            {meetings && meetings.recent.length > 0 && (
              <>
                <SectionTitle>Recent meetings</SectionTitle>
                <Card actions={<Link href="/dashboards/meetings" className="ds-btn ghost small">All meetings <ArrowRight size={13} /></Link>} title="Latest recorded meetings">
                  <ul className="ds-list">
                    {meetings.recent.map((m) => (
                      <li key={m.id}>
                        <span className="ds-list-mark steel" />
                        <div>
                          <strong>{m.title}</strong>
                          <span className="ds-list-sub">{dateLabel(m.date, { weekday: true })}{m.account ? ` · ${m.account.replace(/_/g, " ")}` : ""}{m.action_count ? ` · ${m.action_count} action items` : ""}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              </>
            )}
          </>
        );
      }}
    </DashPage>
  );
}
