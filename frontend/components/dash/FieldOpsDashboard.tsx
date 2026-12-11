"use client";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { ClipboardCheck, DollarSign, CheckCircle2, Hourglass, AlertTriangle, ShieldAlert, MapPin, Clock3 } from "lucide-react";
import { money, num, pct, dateLabel, timeAgo, isStale, AXIS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Banner, Empty, ChartTooltip, Freshness, SectionTitle, Badge } from "./ui";

interface FieldVu {
  synced_at: string | null; tickets_30d: number; value_30d: number; approved_30d: number;
  status: { status: string; tickets: number; value: number }[];
  daily: { day: string; tickets: number; value: number }[];
  awaiting: { bucket: string; submitted: number; unsubmitted: number; value: number }[];
  customers: { name: string; tickets: number; value: number; not_approved: number }[];
}
interface Billing {
  branches: { branch_code: string; name: string; tickets: number; approved: number; pending: number; exception: number }[];
  checks: { check: string; label: string; pass: number; warning: number; fail: number; skipped: number; pass_rate: number | null }[];
  exceptions_open: number; exceptions_high: number;
  exceptions_by_type: { type: string; label: string; priority: string; open: number; older_14d: number }[];
  exceptions_by_branch: { branch_code: string; name: string; open: number; high: number }[];
  exceptions_weekly: { week: string; opened: number; resolved: number }[];
}
interface FieldOps { fieldvu: FieldVu | null; billing: Billing | null; billing_connected: boolean }

const STATUS_TONE: Record<string, "good" | "warn" | "bad" | "steel" | "neutral"> = {
  Approved: "good", Submitted: "steel", Approving: "steel", Unsubmitted: "warn", Deleted: "neutral", Reversed: "neutral", Reversal: "neutral",
};

export default function FieldOpsDashboard() {
  return (
    <DashPage<FieldOps> path="/api/dashboards/field-ops">
      {({ fieldvu: fv, billing: bill }) => {
        const awaitingTotal = fv?.awaiting.reduce((a, b) => a + b.submitted + b.unsubmitted, 0) || 0;
        const awaitingValue = fv?.awaiting.reduce((a, b) => a + b.value, 0) || 0;
        const old = fv?.awaiting.find((b) => b.bucket === "30+ days");
        const weekly = bill?.exceptions_weekly.map((w) => ({ ...w, label: w.week })) || [];
        return (
          <>
            <PageHeader
              eyebrow="FieldVu + IPS Billing platform"
              title="Field Tickets & Billing"
              subtitle="Ticket volume and approvals from FieldVu, and the billing platform's automatic checks on each ticket (GPS, time card, JSA)."
              actions={fv ? <Freshness items={[{ label: "FieldVu", value: timeAgo(fv.synced_at), stale: isStale(fv.synced_at, 3) }]} /> : null}
            />

            {fv && (
              <>
                <div className="ds-metrics">
                  <Metric label="Tickets · 30 days" icon={ClipboardCheck} value={num(fv.tickets_30d)} sub="by work date" />
                  <Metric label="Ticket value · 30 days" icon={DollarSign} value={money(fv.value_30d, { compact: true })} />
                  <Metric label="Approved · 30 days" icon={CheckCircle2} value={pct(fv.tickets_30d ? fv.approved_30d / fv.tickets_30d : null)} sub={`${num(fv.approved_30d)} tickets`} />
                  <Metric label="Awaiting approval" icon={Hourglass} value={num(awaitingTotal)} sub={`${money(awaitingValue, { compact: true })} not yet approved`} />
                  <Metric label="Waiting 30+ days" icon={Clock3} value={num(old ? old.submitted + old.unsubmitted : 0)} sub={money(old?.value, { compact: true })}
                    tone={old && old.submitted + old.unsubmitted > 100 ? "warn" : ""} />
                </div>

                {old && old.value > 1_000_000 && (
                  <div style={{ marginTop: 16 }}>
                    <Banner tone="warn">
                      {num(old.submitted + old.unsubmitted)} tickets worth {money(old.value, { compact: true })} were worked more than 30 days ago and are still not approved in FieldVu.
                    </Banner>
                  </div>
                )}

                <div className="ds-grid main-side">
                  <Card title="Tickets per day" subtitle="FieldVu ticket value by work date, last 60 days (deleted and reversed excluded)">
                    <div className="ds-chart">
                      <ResponsiveContainer>
                        <BarChart data={fv.daily} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                          <CartesianGrid vertical={false} />
                          <XAxis dataKey="day" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} />
                          <YAxis tickFormatter={(v) => money(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={56} />
                          <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v, k) => (k === "value" ? money(v) : num(v))} labelFormat={(d) => dateLabel(String(d), { weekday: true })} />} />
                          <Bar dataKey="value" name="Ticket value" fill="#EC1C24" maxBarSize={12} radius={[2, 2, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                  <Card title="Not yet approved, by age" subtitle="Submitted and unsubmitted tickets, any work date" flush>
                    <table className="ds-table">
                      <thead><tr><th>Worked</th><th className="num">Submitted</th><th className="num">Unsubmitted</th><th className="num">Value</th></tr></thead>
                      <tbody>
                        {fv.awaiting.map((b) => (
                          <tr key={b.bucket}>
                            <td className="strong" style={{ whiteSpace: "nowrap" }}>{b.bucket} ago</td>
                            <td className="num">{num(b.submitted)}</td>
                            <td className={`num ${b.unsubmitted ? "ds-warn" : ""}`}>{num(b.unsubmitted)}</td>
                            <td className="num">{money(b.value)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot><tr><td>Total</td><td className="num">{num(fv.awaiting.reduce((a, b) => a + b.submitted, 0))}</td><td className="num">{num(fv.awaiting.reduce((a, b) => a + b.unsubmitted, 0))}</td><td className="num">{money(awaitingValue)}</td></tr></tfoot>
                    </table>
                    <div style={{ padding: "12px 18px 10px" }}>
                      <div className="ds-muted" style={{ fontSize: 11.5, marginBottom: 6 }}>Status of tickets worked in the last 30 days</div>
                      <div className="ds-chip-row">
                        {fv.status.map((s) => <Badge key={s.status} tone={STATUS_TONE[s.status] || "neutral"}>{s.status} · {num(s.tickets)}</Badge>)}
                      </div>
                    </div>
                  </Card>
                </div>

                <Card title="Top customers · 30 days" subtitle="Ticket value by customer" flush>
                  <div className="ds-table-wrap">
                    <table className="ds-table">
                      <thead><tr><th>Customer</th><th className="num">Tickets</th><th className="num">Value</th><th className="num">Not approved</th><th className="num">Approved</th></tr></thead>
                      <tbody>
                        {fv.customers.map((c) => {
                          const approved = c.tickets ? (c.tickets - c.not_approved) / c.tickets : null;
                          return (
                            <tr key={c.name}>
                              <td className="strong">{c.name}</td>
                              <td className="num">{num(c.tickets)}</td>
                              <td className="num">{money(c.value)}</td>
                              <td className="num">{num(c.not_approved)}</td>
                              <td className="num">
                                <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                                  <div className={`ds-progress ${(approved || 0) >= 0.85 ? "good" : "warn"}`} style={{ width: 70 }}><span style={{ width: `${(approved || 0) * 100}%` }} /></div>
                                  {pct(approved)}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            )}

            {bill && (
              <>
                <SectionTitle>Billing platform checks</SectionTitle>
                <div className="ds-metrics">
                  <Metric label="Open exceptions" icon={AlertTriangle} value={num(bill.exceptions_open)} sub={`${num(bill.exceptions_by_type.reduce((a, t) => a + t.older_14d, 0))} older than 14 days`} />
                  <Metric label="High priority" icon={ShieldAlert} value={num(bill.exceptions_high)} sub="missing JSA" tone={bill.exceptions_high ? "warn" : ""} />
                  {bill.checks.map((c) => (
                    <Metric key={c.check} label={c.label} icon={c.check === "gps_match" ? MapPin : c.check === "jsa_present" ? ShieldAlert : Clock3}
                      value={pct(c.pass_rate)} sub={`pass rate · ${num(c.fail)} failed`} tone={(c.pass_rate || 0) < 0.6 ? "warn" : ""} />
                  ))}
                </div>

                <div className="ds-grid main-side">
                  <Card title="Exceptions opened vs resolved" subtitle="Per week, last 12 weeks">
                    <div className="ds-chart">
                      <ResponsiveContainer>
                        <BarChart data={weekly} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                          <CartesianGrid vertical={false} />
                          <XAxis dataKey="week" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} />
                          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={44} />
                          <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => num(v)} labelFormat={(d) => `Week of ${dateLabel(String(d))}`} />} />
                          <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12 }} />
                          <Bar dataKey="opened" name="Opened" fill="#EC1C24" maxBarSize={18} radius={[2, 2, 0, 0]} />
                          <Bar dataKey="resolved" name="Resolved" fill="#465596" maxBarSize={18} radius={[2, 2, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                  <Card title="Check results · 30 days" subtitle="Pass, warning and fail, skipped checks excluded">
                    <div className="ds-bar-list">
                      {bill.checks.map((c) => {
                        const total = c.pass + c.warning + c.fail || 1;
                        return (
                          <div key={c.check}>
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 5 }}>
                              <span>{c.label}</span><strong>{pct(c.pass_rate)} pass</strong>
                            </div>
                            <div className="ds-stack">
                              <span style={{ width: `${(c.pass / total) * 100}%`, background: "var(--good)" }} />
                              <span style={{ width: `${(c.warning / total) * 100}%`, background: "var(--warn)" }} />
                              <span style={{ width: `${(c.fail / total) * 100}%`, background: "var(--ds-red)" }} />
                            </div>
                            <div className="ds-muted" style={{ fontSize: 11.5, marginTop: 4 }}>{num(c.pass)} pass · {num(c.warning)} warning · {num(c.fail)} fail · {num(c.skipped)} skipped</div>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                </div>

                <div className="ds-grid cols-2">
                  <Card title="Open exceptions by branch" flush>
                    <table className="ds-table">
                      <thead><tr><th>Branch</th><th className="num">Open</th><th className="num">High priority</th></tr></thead>
                      <tbody>
                        {bill.exceptions_by_branch.map((b) => (
                          <tr key={b.branch_code}>
                            <td className="strong">{b.branch_code === "Unknown" ? <span className="ds-muted">No ticket match</span> : <>{b.name} <span className="ds-muted" style={{ fontWeight: 400 }}>{b.branch_code}</span></>}</td>
                            <td className="num">{num(b.open)}</td>
                            <td className={`num ${b.high ? "ds-warn" : ""}`}>{num(b.high)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Card>
                  <Card title="Tickets by branch · 30 days" subtitle="Billing platform status" flush>
                    <table className="ds-table">
                      <thead><tr><th>Branch</th><th className="num">Tickets</th><th className="num">Approved</th><th className="num">Pending</th></tr></thead>
                      <tbody>
                        {bill.branches.map((b) => (
                          <tr key={b.branch_code}>
                            <td className="strong">{b.name} <span className="ds-muted" style={{ fontWeight: 400 }}>{b.branch_code}</span></td>
                            <td className="num">{num(b.tickets)}</td>
                            <td className="num">{pct(b.tickets ? b.approved / b.tickets : null)}</td>
                            <td className="num">{num(b.pending)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Card>
                </div>
              </>
            )}

            {!fv && !bill && <Card><Empty title="No field data available">The billing database is not connected on this server.</Empty></Card>}
          </>
        );
      }}
    </DashPage>
  );
}
