"use client";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  LayoutDashboard, DollarSign, Landmark, ClipboardCheck, Users, Truck, CreditCard, MessagesSquare,
  Sparkles, Lightbulb, Database, ShieldCheck, Activity, UserCircle, LogOut, Moon, Sun,
  PanelLeftClose, PanelLeftOpen, Menu, ChevronRight,
  type LucideIcon,
} from "lucide-react";

interface SessionUser {
  id: number;
  email: string;
  name: string | null;
  role: string;
}

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  dashboard?: string;
  when?: (u: SessionUser) => boolean;
}

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Dashboards",
    items: [
      { href: "/dashboards", label: "Overview", icon: LayoutDashboard, dashboard: "overview" },
      { href: "/dashboards/financials", label: "Financials", icon: DollarSign, dashboard: "financials" },
      { href: "/dashboards/receivables", label: "Cash & Receivables", icon: Landmark, dashboard: "receivables" },
      { href: "/dashboards/field-ops", label: "Field Tickets & Billing", icon: ClipboardCheck, dashboard: "field-ops" },
      { href: "/dashboards/workforce", label: "Workforce", icon: Users, dashboard: "workforce" },
      { href: "/dashboards/fleet", label: "Fleet & Safety", icon: Truck, dashboard: "fleet" },
      { href: "/dashboards/spend", label: "Card Spend", icon: CreditCard, dashboard: "spend" },
      { href: "/dashboards/meetings", label: "Meetings", icon: MessagesSquare, dashboard: "meetings" },
    ],
  },
  {
    group: "Brain",
    items: [
      { href: "/ai-chat", label: "Ask the Brain", icon: Sparkles },
      { href: "/tips", label: "Tips", icon: Lightbulb },
    ],
  },
  {
    group: "Platform",
    items: [
      { href: "/data", label: "Data & Connections", icon: Database },
      { href: "/admin/users", label: "Users & Access", icon: ShieldCheck, when: (u) => u.role === "admin" || u.role === "user_manager" },
      { href: "/admin/ops", label: "Ops", icon: Activity, when: (u) => u.role === "admin" },
    ],
  },
];

const ROLE_LABELS: Record<string, string> = { admin: "Admin", user_manager: "User manager", user: "Team member" };
const EXTRA_CRUMBS: Record<string, string[]> = { "/account": ["Account"] };

// Session and dashboard list survive client-side navigation between pages.
let sessionCache: { user: SessionUser | null; dashboards: string[] } | null = null;

function initials(name: string) {
  return name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
}

function isActive(pathname: string, href: string) {
  if (href === "/dashboards") return pathname === "/dashboards";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState(sessionCache);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("ips-rail-collapsed") === "1");
      const saved = localStorage.getItem("ips-theme") === "dark";
      setDark(saved);
      document.documentElement.classList.toggle("dark", saved);
    } catch {
      /* ignore */
    }
    if (sessionCache) return;
    Promise.all([
      fetch("/api/auth/session", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/dashboards", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([s, d]) => {
        sessionCache = {
          user: s?.user || null,
          dashboards: (d?.dashboards || []).map((x: { id: string }) => x.id),
        };
        setSession(sessionCache);
      })
      .catch(() => {});
  }, []);

  useEffect(() => setMobileOpen(false), [pathname]);

  function toggleCollapsed() {
    setCollapsed((c) => {
      try {
        localStorage.setItem("ips-rail-collapsed", c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  }

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("ips-theme", next ? "dark" : "light");
    } catch {
      /* ignore */
    }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    sessionCache = null;
    router.push("/login");
  }

  const user = session?.user || null;
  const dashboards = new Set(session?.dashboards || []);
  const groups = NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => (i.dashboard ? dashboards.has(i.dashboard) : !i.when || (user && i.when(user)))),
  })).filter((g) => g.items.length);

  let crumbs = EXTRA_CRUMBS[pathname] || ["IPS"];
  for (const g of NAV) {
    const item = [...g.items].sort((a, b) => b.href.length - a.href.length).find((i) => isActive(pathname, i.href));
    if (item) {
      crumbs = [g.group, item.label];
      break;
    }
  }
  const flush = pathname.startsWith("/ai-chat");
  const displayName = user?.name || user?.email || "";

  return (
    <div className={`ds-shell ${collapsed ? "rail-collapsed" : ""} ${mobileOpen ? "rail-mobile-open" : ""}`}>
      <aside className="ds-rail" aria-label="Main navigation">
        <Link href="/dashboards" className="ds-rail-brand">
          <Image src="/ips-logo.png" alt="IPS, Inc." width={72} height={45} priority />
          <div className="ds-rail-brand-text">
            <strong>IPS AI Brain</strong>
            <span>Operations</span>
          </div>
        </Link>

        <nav className="ds-rail-nav">
          {groups.map((g) => (
            <div key={g.group} className="ds-rail-group">
              <div className="ds-rail-group-label">{g.group}</div>
              {g.items.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`ds-rail-link ${isActive(pathname, item.href) ? "active" : ""}`}
                    title={collapsed ? item.label : undefined}
                  >
                    <Icon size={17} strokeWidth={1.9} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="ds-rail-foot">
          {user && (
            <div className="ds-rail-user">
              <div className="ds-avatar">{initials(displayName)}</div>
              <div className="ds-rail-user-text">
                <strong>{displayName}</strong>
                <span>{ROLE_LABELS[user.role] || user.role}</span>
              </div>
            </div>
          )}
          <div className="ds-rail-foot-actions">
            <Link href="/account" className={`ds-rail-link small ${pathname === "/account" ? "active" : ""}`} title="Account">
              <UserCircle size={16} strokeWidth={1.9} />
              <span>Account</span>
            </Link>
            <button type="button" className="ds-rail-link small" onClick={toggleTheme} title={dark ? "Light mode" : "Dark mode"}>
              {dark ? <Sun size={16} strokeWidth={1.9} /> : <Moon size={16} strokeWidth={1.9} />}
              <span>{dark ? "Light mode" : "Dark mode"}</span>
            </button>
            <button type="button" className="ds-rail-link small" onClick={logout} title="Sign out">
              <LogOut size={16} strokeWidth={1.9} />
              <span>Sign out</span>
            </button>
          </div>
          <button type="button" className="ds-rail-collapse" onClick={toggleCollapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            <span>Collapse</span>
          </button>
        </div>
      </aside>
      <div className="ds-rail-scrim" onClick={() => setMobileOpen(false)} />

      <div className="ds-shell-main">
        <header className="ds-topbar">
          <button type="button" className="ds-icon-btn ds-topbar-menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu size={18} />
          </button>
          <nav className="ds-crumbs" aria-label="Breadcrumb">
            {crumbs.map((c, i) => (
              <Fragment key={`${c}-${i}`}>
                {i > 0 && <ChevronRight size={14} className="ds-crumb-sep" />}
                <span className={i === crumbs.length - 1 ? "current" : ""}>{c}</span>
              </Fragment>
            ))}
          </nav>
          <div className="ds-topbar-right">
            {!flush && (
              <Link href="/ai-chat" className="ds-btn ghost small">
                <Sparkles size={14} /> Ask the Brain
              </Link>
            )}
          </div>
        </header>
        <main className={`ds-content ${flush ? "flush" : ""}`}>{children}</main>
      </div>
    </div>
  );
}
