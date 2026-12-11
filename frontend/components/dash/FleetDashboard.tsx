"use client";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { Truck, Wrench, SearchCheck, Route, Timer, ShieldCheck } from "lucide-react";
import { num, pct, dateLabel, timeAgo, isStale, AXIS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Empty, ChartTooltip, BarList, Freshness, Badge, SectionTitle } from "./ui";

interface Fleetio {
  vehicles: number; in_service: number; availability: number | null;
  status: { status: string; n: number }[];
  down: { vehicle_unit: string; status_name: string; driver_name: string | null }[];
  inspections_daily: { day: string; inspections: number }[];
  inspected_7d: number; inspection_coverage: number | null;
}
interface Motive {
  latest: string | null; miles_30d: number; drive_hours_30d: number; vehicles_30d: number; drivers_30d: number;
  daily: { day: string; miles: number; vehicles: number; drive_hours: number }[];
  top_vehicles: { vehicle_unit: string; driver: string | null; miles: number; drive_hours: number | null }[];
}
interface Kpa {
  jsas_30d: number; jsas_7d: number;
  daily: { day: string; jsas: number }[];
  forms: { form_name: string; n: number }[];
  top_sites: { job_site: string; n: number }[];
}
interface Fleet { fleetio: Fleetio | null; motive: Motive | null; kpa: Kpa | null; billing_connected: boolean }

const downTone = (s: string) => (/^hard down/i.test(s) ? "bad" : /^missing/i.test(s) ? "bad" : "warn") as "bad" | "warn";

export default function FleetDashboard() {
  return (
    <DashPage<Fleet> path="/api/dashboards/fleet">
      {({ fleetio: fl, motive: mo, kpa }) => (
        <>
          <PageHeader
            eyebrow="Fleetio + Motive + KPA"
            title="Fleet & Safety"
            subtitle="Vehicle status and inspections from Fleetio, miles and drive time from Motive, and job safety analyses (JSAs) from KPA."
            actions={mo ? <Freshness items={[{ label: "Motive", value: timeAgo(mo.latest), stale: isStale(mo.latest, 26) }]} /> : null}
          />

          <div className="ds-metrics">
            {fl && <>
              <Metric label="Active vehicles" icon={Truck} value={num(fl.vehicles)} sub={`${num(fl.in_service)} in service`} />
              <Metric label="Fleet availability" icon={Wrench} value={pct(fl.availability)} sub={`${num(fl.down.length)} down, missing or in the shop`}
                tone={(fl.availability || 0) < 0.85 ? "warn" : ""} />
              <Metric label="Inspected · 7 days" icon={SearchCheck} value={pct(fl.inspection_coverage)} sub={`${num(fl.inspected_7d)} vehicles inspected`} />
            </>}
            {mo && <>
              <Metric label="Miles · 30 days" icon={Route} value={num(mo.miles_30d, { compact: true })} sub={`${num(mo.vehicles_30d)} vehicles · ${num(mo.drivers_30d)} drivers`} />
              <Metric label="Drive hours · 30 days" icon={Timer} value={num(mo.drive_hours_30d)} />
            </>}
            {kpa && <Metric label="JSAs · 30 days" icon={ShieldCheck} value={num(kpa.jsas_30d)} sub={`${num(kpa.jsas_7d)} in the last 7 days`} />}
          </div>

          {fl && (
            <>
              <SectionTitle>Vehicles</SectionTitle>
              <div className="ds-grid main-side">
                <Card title="Inspections per day" subtitle="Fleetio inspection forms submitted, last 30 days">
                  <div className="ds-chart">
                    <ResponsiveContainer>
                      <BarChart data={fl.inspections_daily} margin={{ top: 6, right: 4, left: -14, bottom: 0 }}>
                        <CartesianGrid vertical={false} />
                        <XAxis dataKey="day" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} minTickGap={24} />
                        <YAxis tick={AXIS} axisLine={false} tickLine={false} width={44} allowDecimals={false} />
                        <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => num(v)} labelFormat={(d) => dateLabel(String(d), { weekday: true })} />} />
                        <Bar dataKey="inspections" name="Inspections" fill="#465596" maxBarSize={16} radius={[2, 2, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
                <Card title="Vehicles by status" subtitle="All Fleetio vehicles">
                  <BarList items={fl.status.map((s) => ({ label: s.status, value: s.n }))} format={(v) => num(v)} limit={12} />
                </Card>
              </div>

              <Card title="Vehicles out of service" subtitle="Hard down, missing, in the shop or outsourced for repair" flush>
                {fl.down.length ? (
                  <div className="ds-table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
                    <table className="ds-table">
                      <thead><tr><th>Unit</th><th>Status</th><th>Assigned driver</th></tr></thead>
                      <tbody>
                        {fl.down.map((v) => (
                          <tr key={v.vehicle_unit}>
                            <td className="strong">{v.vehicle_unit}</td>
                            <td><Badge tone={downTone(v.status_name)}>{v.status_name}</Badge></td>
                            <td>{v.driver_name || <span className="ds-muted">Unassigned</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <Empty>Every active vehicle is in service.</Empty>}
              </Card>
            </>
          )}

          {mo && (
            <>
              <SectionTitle>Driving</SectionTitle>
              <div className="ds-grid main-side">
                <Card title="Miles driven per day" subtitle="Motive driving periods, last 30 days">
                  <div className="ds-chart">
                    <ResponsiveContainer>
                      <BarChart data={mo.daily} margin={{ top: 6, right: 4, left: -6, bottom: 0 }}>
                        <CartesianGrid vertical={false} />
                        <XAxis dataKey="day" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} minTickGap={24} />
                        <YAxis tickFormatter={(v) => num(v, { compact: true })} tick={AXIS} axisLine={false} tickLine={false} width={48} />
                        <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => num(v)} labelFormat={(d) => dateLabel(String(d), { weekday: true })} />} />
                        <Bar dataKey="miles" name="Miles" fill="#EC1C24" maxBarSize={16} radius={[2, 2, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
                <Card title="Most-driven vehicles · 7 days" flush>
                  <table className="ds-table">
                    <thead><tr><th>Unit</th><th>Driver</th><th className="num">Miles</th><th className="num">Hours</th></tr></thead>
                    <tbody>
                      {mo.top_vehicles.map((v) => (
                        <tr key={v.vehicle_unit}>
                          <td className="strong">{v.vehicle_unit}</td>
                          <td>{v.driver || <span className="ds-muted">—</span>}</td>
                          <td className="num">{num(v.miles)}</td>
                          <td className="num">{v.drive_hours != null ? v.drive_hours.toFixed(1) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              </div>
            </>
          )}

          {kpa && (
            <>
              <SectionTitle>Safety</SectionTitle>
              <div className="ds-grid cols-3">
                <Card title="JSAs per day" subtitle="KPA, last 30 days">
                  <div className="ds-chart short">
                    <ResponsiveContainer>
                      <BarChart data={kpa.daily} margin={{ top: 6, right: 4, left: -14, bottom: 0 }}>
                        <XAxis dataKey="day" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} minTickGap={30} />
                        <YAxis tick={AXIS} axisLine={false} tickLine={false} width={40} allowDecimals={false} />
                        <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => num(v)} labelFormat={(d) => dateLabel(String(d), { weekday: true })} />} />
                        <Bar dataKey="jsas" name="JSAs" fill="#0F766E" maxBarSize={12} radius={[2, 2, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
                <Card title="Forms used" subtitle="Last 30 days">
                  {kpa.forms.length ? <BarList items={kpa.forms.map((f) => ({ label: f.form_name, value: f.n }))} format={(v) => num(v)} /> : <Empty>No JSAs.</Empty>}
                </Card>
                <Card title="Busiest job sites" subtitle="JSAs, last 30 days">
                  {kpa.top_sites.length ? <BarList items={kpa.top_sites.map((s) => ({ label: s.job_site, value: s.n }))} format={(v) => num(v)} /> : <Empty>No named job sites.</Empty>}
                </Card>
              </div>
            </>
          )}

          {!fl && !mo && !kpa && <Card><Empty title="No fleet data available">The billing database is not connected on this server.</Empty></Card>}
        </>
      )}
    </DashPage>
  );
}
