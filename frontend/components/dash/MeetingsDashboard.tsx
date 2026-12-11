"use client";
import { useMemo, useState } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { CalendarDays, ListChecks, Clock3, Search } from "lucide-react";
import { num, dateLabel, timeAgo, AXIS } from "@/lib/dash";
import { DashPage, PageHeader, Card, Metric, Empty, ChartTooltip, Sheet, Badge } from "./ui";

interface Meeting {
  id: string; title: string; source: string; account: string | null; owner: string | null; date: string;
  participants: number; action_count: number; action_items: string[]; topics: string[]; summary: string | null;
}
interface Meetings {
  meetings_30d: number; actions_30d: number; latest: string | null;
  weekly: { week: string; meetings: number }[];
  sources: { name: string; source: string; n: number; latest: string }[];
  topics: { topic: string; n: number }[];
  recent: Meeting[];
}

const timeLabel = (d: string) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

function MeetingsBody({ data }: { data: Meetings }) {
  const [open, setOpen] = useState<Meeting | null>(null);
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data.recent;
    return data.recent.filter((m) => [m.title, m.account, m.owner, m.summary, ...m.topics].some((v) => v && v.toLowerCase().includes(q)));
  }, [data.recent, query]);

  return (
    <>
      <PageHeader
        eyebrow="Meeting transcripts"
        title="Meetings"
        subtitle="Recorded meetings the Brain has transcribed in the last 30 days, with summaries and action items. Visible to admins only."
      />

      <div className="ds-metrics">
        <Metric label="Meetings · 30 days" icon={CalendarDays} value={num(data.meetings_30d)} />
        <Metric label="Action items · 30 days" icon={ListChecks} value={num(data.actions_30d)} />
        <Metric label="Latest meeting" icon={Clock3} value={timeAgo(data.latest)} sub={data.latest ? dateLabel(data.latest, { weekday: true }) : null} />
      </div>

      <div className="ds-grid main-side">
        <Card title="Meetings per week" subtitle="Last 12 weeks">
          <div className="ds-chart short">
            <ResponsiveContainer>
              <BarChart data={data.weekly} margin={{ top: 6, right: 4, left: -14, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="week" tickFormatter={(d) => dateLabel(d)} tick={AXIS} axisLine={false} tickLine={false} />
                <YAxis tick={AXIS} axisLine={false} tickLine={false} width={40} allowDecimals={false} />
                <Tooltip cursor={{ fill: "rgba(35,31,32,0.04)" }} content={<ChartTooltip format={(v) => num(v)} labelFormat={(d) => `Week of ${dateLabel(String(d))}`} />} />
                <Bar dataKey="meetings" name="Meetings" fill="#465596" maxBarSize={26} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Recording accounts" subtitle="Last 90 days" flush>
          <table className="ds-table">
            <thead><tr><th>Account</th><th className="num">Meetings</th><th className="num">Latest</th></tr></thead>
            <tbody>
              {data.sources.map((s) => (
                <tr key={`${s.source}-${s.name}`}>
                  <td className="strong">{s.name} <span className="ds-muted" style={{ fontWeight: 400 }}>{s.source}</span></td>
                  <td className="num">{num(s.n)}</td>
                  <td className="num ds-muted">{timeAgo(s.latest)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      {data.topics.length > 0 && (
        <Card title="Topics that came up most">
          <div className="ds-chip-row">
            {data.topics.map((t) => (
              <button key={t.topic} type="button" className="ds-chip" onClick={() => setQuery(t.topic)}>{t.topic} · {t.n}</button>
            ))}
          </div>
        </Card>
      )}

      <Card
        title="Recent meetings"
        subtitle="Select a meeting to read its summary and action items"
        flush
        actions={
          <label className="ds-search">
            <Search size={14} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter meetings" aria-label="Filter meetings" />
          </label>
        }
      >
        {rows.length ? (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead><tr><th>When</th><th>Meeting</th><th>Recorded by</th><th className="num">People</th><th className="num">Action items</th></tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id} className="clickable" onClick={() => setOpen(m)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setOpen(m); }}>
                    <td style={{ whiteSpace: "nowrap" }}>{dateLabel(m.date, { weekday: true })} <span className="ds-muted">{timeLabel(m.date)}</span></td>
                    <td className="strong">{m.title}</td>
                    <td>{m.account || m.owner || <span className="ds-muted">—</span>}</td>
                    <td className="num">{m.participants ? num(m.participants) : "—"}</td>
                    <td className="num">{m.action_count ? num(m.action_count) : <span className="ds-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>{query ? "No meetings match that filter." : "No meetings in the last 30 days."}</Empty>}
      </Card>

      <Sheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={open?.title}
        subtitle={open ? `${dateLabel(open.date, { year: true, weekday: true })} · ${timeLabel(open.date)} · ${open.account || open.owner || open.source}` : undefined}
      >
        {open && (
          <>
            {open.topics.length > 0 && (
              <div className="ds-chip-row" style={{ marginBottom: 16 }}>
                {open.topics.map((t) => <Badge key={t} tone="steel" dot={false}>{t}</Badge>)}
              </div>
            )}
            <div className="ds-sheet-section">
              <h3>Summary</h3>
              {open.summary ? <p style={{ whiteSpace: "pre-wrap" }}>{open.summary}</p> : <p className="ds-muted">No summary was recorded for this meeting.</p>}
            </div>
            <div className="ds-sheet-section">
              <h3>Action items</h3>
              {open.action_items.length ? (
                <ul className="ds-list">
                  {open.action_items.map((a, i) => <li key={i}><span className="ds-list-mark" />{a}</li>)}
                </ul>
              ) : <p className="ds-muted">No action items were captured.</p>}
            </div>
          </>
        )}
      </Sheet>
    </>
  );
}

export default function MeetingsDashboard() {
  return <DashPage<Meetings> path="/api/dashboards/meetings">{(data) => <MeetingsBody data={data} />}</DashPage>;
}
