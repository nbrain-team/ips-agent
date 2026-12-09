"use client";
import { useEffect, useMemo, useState } from "react";
import Header from "@/components/layout/Header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Database, KeyRound, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";

interface User {
  id: number;
  email: string;
  name: string | null;
  role: string;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
  last_login_method: string | null;
  data_sources: string[] | null;
}

interface DataSource {
  key: string;
  label: string;
  group: string;
  description: string;
  configured: boolean;
}

// null = every data source (current and future); an array = only those.
type Grant = string[] | null;

export default function AdminUsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [sources, setSources] = useState<DataSource[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("user");
  const [newGrant, setNewGrant] = useState<Grant>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/admin/users", { credentials: "include" });
    if (res.ok) setUsers(await res.json());
    else setError("Admin access required");
  }
  useEffect(() => {
    load();
    fetch("/api/admin/users/data-sources", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSources(d?.sources || []))
      .catch(() => {});
    fetch("/api/auth/session", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setIsAdmin(d?.user?.role === "admin"))
      .catch(() => {});
  }, []);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null); setError(null);
    const body: Record<string, unknown> = { email, name, role };
    if (isAdmin && role !== "admin") body.data_sources = newGrant;
    const res = await fetch("/api/admin/users", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error || "Failed to create user");
    setNotice(`User created — temporary password: ${data.temp_password}`);
    setEmail(""); setName(""); setNewGrant(null);
    load();
  }

  async function setUserRole(id: number, newRole: string) {
    setError(null);
    const res = await fetch(`/api/admin/users/${id}`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: newRole }),
    });
    if (!res.ok) setError((await res.json()).error || "Failed to change role");
    load();
  }

  async function toggleActive(u: User) {
    await fetch(`/api/admin/users/${u.id}`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: !u.is_active }),
    });
    load();
  }

  async function resetPassword(id: number) {
    const res = await fetch(`/api/admin/users/${id}/reset-password`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (res.ok) setNotice(`Temporary password: ${data.temp_password}`);
  }

  async function saveGrant(u: User, grant: Grant) {
    setNotice(null); setError(null);
    const res = await fetch(`/api/admin/users/${u.id}/data-access`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data_sources: grant }),
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error || "Failed to save data access");
    setNotice(`Data access saved for ${u.email}`);
    setEditingId(null);
    load();
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 max-w-4xl w-full mx-auto p-6 space-y-6">
        <h1 className="text-2xl font-semibold text-ips-charcoal">User management</h1>

        {notice && (
          <div className="border border-green-300 bg-green-50 text-green-800 rounded-lg px-3 py-2 text-sm font-mono">
            {notice}
          </div>
        )}
        {error && <p className="text-sm text-ips-red">{error}</p>}

        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-ips-red" /> Create user
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={createUser} className="space-y-4">
              <div className="flex flex-wrap gap-2 items-center">
                <Input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required className="w-56" />
                <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className="w-44" />
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="h-10 rounded-md border border-ips-border bg-white px-2 text-sm"
                >
                  <option value="user">User</option>
                  <option value="user_manager">User manager</option>
                  <option value="admin">Admin</option>
                </select>
                <Button type="submit">Create</Button>
              </div>
              {isAdmin && role !== "admin" && (
                <DataAccessPicker sources={sources} grant={newGrant} onChange={setNewGrant} />
              )}
              {role === "admin" && (
                <p className="text-xs text-ips-charcoal-600">Admins can use every data source.</p>
              )}
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Users ({users.length})</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {users.map((u) => (
                <div key={u.id} className="border-b border-ips-border pb-2 last:border-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium w-56 truncate">{u.email}</span>
                    <span className="text-ips-charcoal-600 w-32 truncate">{u.name || "—"}</span>
                    <select
                      value={u.role}
                      onChange={(e) => setUserRole(u.id, e.target.value)}
                      className="h-8 rounded border border-ips-border bg-white px-1.5 text-xs"
                    >
                      <option value="user">user</option>
                      <option value="user_manager">user_manager</option>
                      <option value="admin">admin</option>
                    </select>
                    <Badge variant={u.is_active ? "steel" : "outline"}>
                      {u.is_active ? "active" : "disabled"}
                    </Badge>
                    <AccessBadge user={u} total={sources.length} />
                    <span className="text-xs text-ips-charcoal-600" title={u.last_login_at || undefined}>
                      {u.last_login_at
                        ? `Last login ${new Date(u.last_login_at).toLocaleDateString()}${u.last_login_method === "microsoft" ? " · Microsoft" : ""}`
                        : "No login recorded"}
                    </span>
                    <span className="ml-auto flex gap-1.5">
                      {isAdmin && u.role !== "admin" && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditingId(editingId === u.id ? null : u.id)}
                        >
                          <Database className="h-3 w-3" /> Data access
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => resetPassword(u.id)}>
                        <KeyRound className="h-3 w-3" /> Reset PW
                      </Button>
                      <Button variant={u.is_active ? "danger" : "secondary"} size="sm" onClick={() => toggleActive(u)}>
                        {u.is_active ? "Disable" : "Enable"}
                      </Button>
                    </span>
                  </div>
                  {editingId === u.id && (
                    <DataAccessEditor
                      sources={sources}
                      initial={u.data_sources}
                      onCancel={() => setEditingId(null)}
                      onSave={(grant) => saveGrant(u, grant)}
                    />
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

function AccessBadge({ user, total }: { user: User; total: number }) {
  if (user.role === "admin" || user.data_sources === null) {
    return <Badge variant="outline">all data</Badge>;
  }
  if (user.data_sources.length === 0) {
    return <Badge variant="default">no data access</Badge>;
  }
  return (
    <Badge variant="outline">
      {user.data_sources.length}{total ? ` of ${total}` : ""} data sources
    </Badge>
  );
}

function DataAccessEditor({
  sources,
  initial,
  onCancel,
  onSave,
}: {
  sources: DataSource[];
  initial: Grant;
  onCancel: () => void;
  onSave: (grant: Grant) => void;
}) {
  const [grant, setGrant] = useState<Grant>(initial);
  return (
    <div className="mt-3 rounded-lg border border-ips-border bg-ips-surface p-3 space-y-3">
      <DataAccessPicker sources={sources} grant={grant} onChange={setGrant} />
      <div className="flex justify-end gap-1.5">
        <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
        <Button size="sm" onClick={() => onSave(grant)}>Save data access</Button>
      </div>
    </div>
  );
}

function DataAccessPicker({
  sources,
  grant,
  onChange,
}: {
  sources: DataSource[];
  grant: Grant;
  onChange: (grant: Grant) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, DataSource[]>();
    for (const s of sources) map.set(s.group, [...(map.get(s.group) || []), s]);
    return [...map.entries()];
  }, [sources]);
  const all = grant === null;
  const selected = new Set(grant || []);

  function toggle(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(sources.map((s) => s.key).filter((k) => next.has(k)));
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-4">
        <span className="text-xs font-semibold uppercase tracking-wide text-ips-charcoal-600">Data access</span>
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="radio" checked={all} onChange={() => onChange(null)} className="accent-ips-red" />
          All data sources
        </label>
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input
            type="radio"
            checked={!all}
            onChange={() => onChange(all ? sources.map((s) => s.key) : grant)}
            className="accent-ips-red"
          />
          Only selected
        </label>
        {!all && (
          <span className="text-xs text-ips-charcoal-600">
            {selected.size} of {sources.length} selected
          </span>
        )}
      </div>
      {!all && (
        <div className="grid gap-3 sm:grid-cols-2">
          {groups.map(([group, list]) => (
            <div key={group}>
              <div className="text-xs font-semibold text-ips-charcoal mb-1">{group}</div>
              <div className="space-y-1">
                {list.map((s) => (
                  <label
                    key={s.key}
                    className={cn("flex items-start gap-2 cursor-pointer", !s.configured && "opacity-60")}
                    title={s.description}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(s.key)}
                      onChange={() => toggle(s.key)}
                      className="mt-0.5 accent-ips-red"
                    />
                    <span>
                      {s.label}
                      {!s.configured && <span className="ml-1 text-xs text-ips-charcoal-600">(not connected)</span>}
                      <span className="block text-xs text-ips-charcoal-600">{s.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
