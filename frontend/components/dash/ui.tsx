"use client";
import { useEffect, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, X, AlertTriangle, Info, type LucideIcon } from "lucide-react";
import { pct, useApi, type ApiError } from "@/lib/dash";

/** Loads a dashboard endpoint and renders it once data arrives. */
export function DashPage<T>({ path, children }: { path: string; children: (data: T) => ReactNode }) {
  const { data, error, loading, reload } = useApi<T>(path);
  if (error) return <div className="ds-dash"><ErrorState error={error} onRetry={reload} /></div>;
  if (loading && !data) return <div className="ds-dash"><Loading /></div>;
  return <div className="ds-dash">{data && children(data)}</div>;
}

type Icon = LucideIcon;

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="ds-dash-head">
      <div>
        {eyebrow && <div className="ds-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="ds-dash-head-actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, subtitle, actions, children, className = "", flush = false }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean;
}) {
  return (
    <section className={`ds-card ${flush ? "flush" : ""} ${className}`}>
      {(title || actions) && (
        <header className="ds-card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="ds-card-actions">{actions}</div>}
        </header>
      )}
      <div className="ds-card-body">{children}</div>
    </section>
  );
}

export function Delta({ value, invert = false, suffix = "vs prior", points = false }: { value: number | null | undefined; invert?: boolean; suffix?: string; points?: boolean }) {
  if (value == null) return null;
  const up = value >= 0;
  const good = invert ? !up : up;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  const abs = Math.abs(value);
  return (
    <span className={`ds-delta ${good ? "good" : "bad"}`}>
      <Arrow size={13} strokeWidth={2.4} />
      {points ? `${(abs * 100).toFixed(1)} pts` : pct(abs, abs < 0.1 ? 1 : 0)}
      {suffix && <span className="ds-delta-suffix">{suffix}</span>}
    </span>
  );
}

export function Metric({ label, value, sub, delta, icon: IconCmp, tone, onClick }: {
  label: string; value: ReactNode; sub?: ReactNode; delta?: ReactNode; icon?: Icon; tone?: "warn" | "bad" | ""; onClick?: () => void;
}) {
  const body = (
    <>
      <div className="ds-metric-top">
        <span className="ds-metric-label">{label}</span>
        {IconCmp && <IconCmp size={15} className="ds-metric-icon" />}
      </div>
      <div className="ds-metric-value">{value}</div>
      <div className="ds-metric-foot">
        {delta}
        {sub && <span className="ds-metric-sub">{sub}</span>}
      </div>
    </>
  );
  if (onClick) {
    return <button type="button" className={`ds-metric clickable ${tone || ""}`} onClick={onClick}>{body}</button>;
  }
  return <div className={`ds-metric ${tone || ""}`}>{body}</div>;
}

export function Badge({ tone = "neutral", children, dot = true }: { tone?: "neutral" | "good" | "bad" | "warn" | "steel"; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`ds-pill ${tone}`}>
      {dot && <span className="ds-pill-dot" />}
      {children}
    </span>
  );
}

export function Banner({ tone = "info", children }: { tone?: "info" | "warn"; children: ReactNode }) {
  const IconCmp = tone === "warn" ? AlertTriangle : Info;
  return (
    <div className={`ds-banner ${tone}`}>
      <IconCmp size={15} />
      <div>{children}</div>
    </div>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <div className="ds-section-title">{children}</div>;
}

export function Loading() {
  return (
    <div className="ds-dash-loading">
      <div className="ds-skel-row">
        {[0, 1, 2, 3].map((i) => <div key={i} className="ds-skel tile" />)}
      </div>
      <div className="ds-skel block" />
      <span className="ds-sr">Loading…</span>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError | null; onRetry?: () => void }) {
  return (
    <div className="ds-empty-state">
      <AlertTriangle size={20} />
      <h3>{error?.status === 403 ? "Not available for your access" : "Could not load this dashboard"}</h3>
      <p>{error?.status === 403 ? "This dashboard uses a data source you have not been given. An admin can grant it in User management." : error?.message}</p>
      {onRetry && error?.status !== 403 && <button type="button" className="ds-btn" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="ds-empty-state small">
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
    </div>
  );
}

export function Sheet({ open, onClose, title, subtitle, children, width = 560 }: {
  open: boolean; onClose: () => void; title?: ReactNode; subtitle?: ReactNode; children?: ReactNode; width?: number;
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <div className={`ds-sheet-root ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="ds-sheet-scrim" onClick={onClose} />
      <aside className="ds-sheet" style={{ width }} role="dialog" aria-label={typeof title === "string" ? title : undefined}>
        <header className="ds-sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="ds-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="ds-sheet-body">{open ? children : null}</div>
      </aside>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="ds-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className={`ds-tab ${value === t.id ? "active" : ""}`} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Sparkline({ values, width = 96, height = 28, color = "var(--ds-steel)" }: { values: (number | null)[]; width?: number; height?: number; color?: string }) {
  const pts = (values || []).map((v, i) => [i, v] as const).filter(([, v]) => v != null) as [number, number][];
  if (pts.length < 2) return <span className="ds-muted">—</span>;
  const xs = values.length - 1 || 1;
  const vals = pts.map(([, v]) => v);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const x = (i: number) => (i / xs) * (width - 4) + 2;
  const y = (v: number) => height - 3 - ((v - min) / span) * (height - 6);
  const d = pts.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const [lx, lv] = pts[pts.length - 1];
  return (
    <svg width={width} height={height} aria-hidden="true" style={{ display: "block" }}>
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(lx)} cy={y(lv)} r="2.2" fill={color} />
    </svg>
  );
}

export function Freshness({ items }: { items: ({ label: string; value: string; stale?: boolean } | null | false)[] }) {
  return (
    <div className="ds-fresh">
      {items.filter(Boolean).map((i) => i && (
        <span key={i.label} className={`ds-fresh-item ${i.stale ? "stale" : ""}`}>
          <span className="ds-fresh-dot" />
          {i.label}: <strong>{i.value}</strong>
        </span>
      ))}
    </div>
  );
}

export function BarList({ items, format, tone, limit = 10 }: {
  items: { label: string; value: number; note?: string }[]; format: (v: number) => string; tone?: "red"; limit?: number;
}) {
  const shown = items.slice(0, limit);
  const max = Math.max(...shown.map((i) => Math.abs(i.value)), 1);
  return (
    <div className="ds-bar-list">
      {shown.map((i) => (
        <div key={i.label} className={`ds-bar-item ${tone || ""}`}>
          <span title={i.label}>{i.label}</span>
          <span className="val">{format(i.value)}{i.note && <small>{i.note}</small>}</span>
          <div className="track"><span style={{ width: `${(Math.abs(i.value) / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

interface TipPayload { dataKey?: string | number; name?: string; value?: number; color?: string; fill?: string }

export function ChartTooltip({ active, payload, label, format = (v) => String(v), labelFormat = (l) => String(l) }: {
  active?: boolean; payload?: TipPayload[]; label?: string | number; format?: (v: number, key?: string | number) => string; labelFormat?: (l: string | number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="ds-chart-tip">
      <div className="ds-chart-tip-label">{labelFormat(label ?? "")}</div>
      {payload.filter((p) => p.value != null).map((p) => (
        <div key={String(p.dataKey)} className="ds-chart-tip-row">
          <span className="ds-chart-tip-dot" style={{ background: p.color || p.fill }} />
          <span>{p.name}</span>
          <strong>{format(p.value as number, p.dataKey)}</strong>
        </div>
      ))}
    </div>
  );
}
