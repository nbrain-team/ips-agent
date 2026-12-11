"use client";
import { useCallback, useEffect, useState } from "react";

export interface ApiError {
  status: number;
  message: string;
}

/** GET a dashboard endpoint with the session cookie; reload() refetches. */
export function useApi<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fetch(path, { credentials: "include" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw { status: r.status, message: body.error || `Request failed (${r.status})` };
        return body as T;
      })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError({ status: e.status || 0, message: e.message || "Network error" }))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [path, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function money(v: number | null | undefined, opts: { compact?: boolean } = {}) {
  if (v == null || Number.isNaN(v)) return "—";
  const neg = v < 0;
  const a = Math.abs(v);
  let s: string;
  if (opts.compact && a >= 1e6) s = `$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  else if (opts.compact && a >= 1e3) s = `$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  else s = `$${Math.round(a).toLocaleString("en-US")}`;
  return neg ? `−${s}` : s;
}

export function num(v: number | null | undefined, opts: { compact?: boolean } = {}) {
  if (v == null || Number.isNaN(v)) return "—";
  if (opts.compact && Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (opts.compact && Math.abs(v) >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
  if (opts.compact && Math.abs(v) >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return Math.round(v).toLocaleString("en-US");
}

export function pct(v: number | null | undefined, digits = 0) {
  if (v == null || Number.isNaN(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

export function change(cur: number | null | undefined, prev: number | null | undefined) {
  if (cur == null || prev == null || !prev) return null;
  return (cur - prev) / Math.abs(prev);
}

/** "2026-10" → "Oct" (or "Oct 2026" with year). */
export function monthLabel(m: string | null | undefined, opts: { year?: boolean } = {}) {
  if (!m) return "—";
  const [y, mm] = m.split("-").map(Number);
  return opts.year ? `${MONTHS[mm - 1]} ${y}` : MONTHS[mm - 1];
}

/** Date-only strings are shown as written; timestamps in Central time. */
export function dateLabel(d: string | null | undefined, opts: { year?: boolean; weekday?: boolean } = {}) {
  if (!d) return "—";
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(d);
  const date = new Date(dateOnly ? `${d}T12:00:00Z` : d);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: opts.year ? "numeric" : undefined,
    weekday: opts.weekday ? "short" : undefined,
    timeZone: dateOnly ? "UTC" : "America/Chicago",
  });
}

export function timeAgo(d: string | null | undefined) {
  if (!d) return "—";
  const ms = Date.now() - new Date(d).getTime();
  if (Number.isNaN(ms)) return "—";
  const min = Math.round(ms / 60000);
  if (min < 2) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h} hr ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function isStale(d: string | null | undefined, hours: number) {
  if (!d) return true;
  return Date.now() - new Date(d).getTime() > hours * 3600000;
}

/** Brand-led chart palette: IPS red, steel, charcoal, then supporting hues. */
export const PALETTE = ["#EC1C24", "#465596", "#4C4C4C", "#0F766E", "#B45309", "#9AA7E0", "#F28B8F", "#7C3AED", "#64748B", "#A3A3A3"];

export const DIVISION_COLORS: Record<string, string> = {
  "100": "#EC1C24",
  "200": "#465596",
  "800": "#0F766E",
  "400": "#B45309",
  "900": "#4C4C4C",
  "600": "#A3A3A3",
  "300": "#9AA7E0",
};

export const AXIS = { fontSize: 11, fill: "#8a8587" };
