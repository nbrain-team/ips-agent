"use client";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, Cell, LabelList } from "recharts";
import { Users, HardHat, UserPlus, UserMinus, RefreshCcw, Clock3 } from "lucide-react";
import { num, pct, monthLabel, dateLabel, timeAgo, isStale, AXIS, DIVISION_COLORS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Empty, ChartTooltip, BarList, Freshness, Badge, SectionTitle } from "./ui";

interface Hours {
  through: string | null; pulled_at: string | null; regular_30d: number; overtime_30d: number; ot_share: number | null;
  by_department: { dept: string; name: string; regular: number; overtime: number; employees: number; ot_share: number | null }[];
  weekly: { week: string; regular: number; overtime: number }[];
  codes: { code: string; hours: number }[];
}
interface Workforce {
  synced_at: string | null; headcount: number; hourly: number; hires_90d: number; terms_90d: number; turnover_12mo: number | null;
  divisions: { code: string; name: string; headcount: number }[];
  by_department: { code: string; department: string; location: string; headcount: number }[];
  flow: { month: string; hires: number; terms: number }[];
  tenure: { bucket: string; n: number }[];
  recent: { kind: "hire" | "term"; name: string; title: string; department: string; location: string; date: string }[];
  hours: Hours | null;
}

const PAY_CODES: Record<string, string> = { R: "Regular", O: "Overtime", OT1: "Overtime (OT1)", OT5: "Overtime (OT5)", HOT: "Overtime (HOT)" };

export default function WorkforceDashboard() {
  return (
    <DashPage<Workforce> path="/api/dashboards/workforce">
      {(data) => {
        const h = data.hours;
        return (
          <>
            <PageHeader
              eyebrow="Paycom"
              title="Workforce"
              subtitle="Active employees, hiring and turnover from Paycom, plus regular and overtime hours from Paycom time entries."
              actions={<Freshness items={[
                { label: "Employees", value: timeAgo(data.synced_at), stale: isStale(data.synced_at, 30) },
                h?.through ? { label: "Hours through", value: dateLabel(h.through), stale: false } : null,
              ]} />}
            />

            <div className="ds-metrics">
              <Metric label="Active employees" icon={Users} value={num(data.headcount)} />
              <Metric label="Hourly employees" icon={HardHat} value={num(data.hourly)} sub={pct(data.headcount ? data.hourly / data.headcount : null) + " of headcount"} />
              <Metric label="Hires · last 3 months" icon={UserPlus} value={num(data.hires_90d)} />
              <Metric label="Terminations · last 3 months" icon={UserMinus} value={num(data.terms_90d)} />
              <Metric label="Turnover · 12 months" icon={RefreshCcw} value={pct(data.turnover_12mo)} sub="12 months of terminations ÷ current headcount" />
              {h && <Metric label="Overtime share · 30 days" icon={Clock3} value={pct(h.ot_share, 1)}
                sub={`${num(h.overtime_30d)} of ${num(h.regular_30d + h.overtime_30d)} hours`} tone={(h.ot_share || 0) > 0.25 ? "warn" : ""} />}
            </div>

            <div className="ds-grid main-side">
              <Card title="Hires and terminations" subtitle="By month, last 12 months">
                <div className="ds-chart">
                  <ResponsiveContainer>
                    <BarChart data={data.flow} margin={{ top: 6, right: 4, left: -14, bottom: 0 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="month" tickFormatter={(m) => monthLabel(m)} tick={AXIS} axisLine={false} tickLine={false} />
                      <YAxis tick={AXIS} axisLine={false} tickLine={false} width={44} allowDecimals={false} />
                      <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => num(v)} labelFormat={(m) => monthLabel(String(m), { year: true })} />} />
                      <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="hires" name="Hires" fill="#465596" maxBarSize={22} radius={[2, 2, 0, 0]} />
                      <Bar dataKey="terms" name="Terminations" fill="#EC1C24" maxBarSize={22} radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card title="People by division" subtitle="Active employees">
                <div className="ds-chart">
                  <ResponsiveContainer>
                    <BarChart data={data.divisions} layout="vertical" margin={{ top: 0, right: 36, left: 0, bottom: 0 }}>
                      <XAxis type="number" hide />
                      <YAxis type="category" dataKey="name" tick={AXIS} axisLine={false} tickLine={false} width={130} />
                      <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => num(v)} />} />
                      <Bar dataKey="headcount" name="Employees" maxBarSize={18} radius={[0, 3, 3, 0]}>
                        {data.divisions.map((d) => <Cell key={d.code} fill={DIVISION_COLORS[d.code] || "#8a8587"} />)}
                        <LabelList dataKey="headcount" position="right" style={{ fontSize: 11.5, fill: "var(--ds-text)", fontWeight: 600 }} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>

            {h && (
              <>
                <SectionTitle>Hours</SectionTitle>
                <div className="ds-grid main-side">
                  <Card title="Regular and overtime hours by week" subtitle="Paycom time entries, last 12 weeks">
                    <div className="ds-chart">
                      <ResponsiveContainer>
                        <BarChart data={h.weekly} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                          <CartesianGrid vertical={false} />
                          <XAxis dataKey="week" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} />
                          <YAxis tickFormatter={(v) => num(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={48} />
                          <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => `${num(v)} hrs`} labelFormat={(d) => `Week of ${dateLabel(String(d))}`} />} />
                          <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12 }} />
                          <Bar dataKey="regular" name="Regular" stackId="h" fill="#465596" maxBarSize={30} />
                          <Bar dataKey="overtime" name="Overtime" stackId="h" fill="#EC1C24" maxBarSize={30} radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                  <Card title="Hours by pay code" subtitle="Last 30 days">
                    {h.codes.length ? <BarList items={h.codes.map((c) => ({ label: PAY_CODES[c.code] ? (c.code.length > 1 ? PAY_CODES[c.code] : `${PAY_CODES[c.code]} · ${c.code}`) : c.code, value: c.hours }))} format={(v) => `${num(v)} hrs`} /> : <Empty>No hours.</Empty>}
                  </Card>
                </div>

                <Card title="Overtime by department · 30 days" subtitle="Departments with the most hours" flush>
                  <div className="ds-table-wrap">
                    <table className="ds-table">
                      <thead><tr><th>Department</th><th className="num">Employees</th><th className="num">Regular hrs</th><th className="num">Overtime hrs</th><th className="num">Overtime share</th></tr></thead>
                      <tbody>
                        {h.by_department.map((d) => {
                          const s = d.ot_share || 0;
                          return (
                            <tr key={d.dept}>
                              <td className="strong">{d.name} <span className="ds-muted" style={{ fontWeight: 400 }}>{d.dept}</span></td>
                              <td className="num">{num(d.employees)}</td>
                              <td className="num">{num(d.regular)}</td>
                              <td className="num">{num(d.overtime)}</td>
                              <td className="num">
                                <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                                  <div className={`ds-progress ${s > 0.35 ? "bad" : s > 0.2 ? "warn" : "good"}`} style={{ width: 70 }}><span style={{ width: `${Math.min(1, s) * 100}%` }} /></div>
                                  {pct(d.ot_share, 1)}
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

            <div className="ds-grid cols-2">
              <Card title="Largest departments" subtitle="Active employees" flush>
                <div className="ds-table-wrap">
                  <table className="ds-table">
                    <thead><tr><th>Department</th><th>Location</th><th className="num">Employees</th></tr></thead>
                    <tbody>
                      {data.by_department.map((d) => (
                        <tr key={d.code}>
                          <td className="strong">{d.department} <span className="ds-muted" style={{ fontWeight: 400 }}>{d.code}</span></td>
                          <td>{d.location}</td>
                          <td className="num">{num(d.headcount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card title="Tenure" subtitle="Active employees by years of service">
                <BarList items={data.tenure.map((t) => ({ label: t.bucket, value: t.n }))} format={(v) => num(v)} limit={8} />
              </Card>
            </div>

            <Card title="Recent hires and departures" subtitle="Last 30 days" flush>
              {data.recent.length ? (
                <div className="ds-table-wrap">
                  <table className="ds-table">
                    <thead><tr><th>Date</th><th></th><th>Name</th><th>Title</th><th>Department</th><th>Location</th></tr></thead>
                    <tbody>
                      {data.recent.map((r, i) => (
                        <tr key={`${r.kind}-${r.name}-${i}`}>
                          <td>{dateLabel(r.date, { year: true })}</td>
                          <td><Badge tone={r.kind === "hire" ? "steel" : "bad"}>{r.kind === "hire" ? "Hired" : "Left"}</Badge></td>
                          <td className="strong">{r.name}</td>
                          <td>{r.title}</td>
                          <td>{r.department}</td>
                          <td>{r.location}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty>No hires or departures in the last 30 days.</Empty>}
            </Card>
          </>
        );
      }}
    </DashPage>
  );
}
