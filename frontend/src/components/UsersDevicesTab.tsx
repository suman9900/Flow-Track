import { useState } from "react";
import { Check, Copy, QrCode } from "lucide-react";
import {
  api,
  type DeviceAdminItem,
  type PairingCodeCreateResponse,
  type UserDetail,
} from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";
import { ScrollReveal } from "../utils/motion";
import { useActionError } from "../utils/useActionError";
import { AdminAccessCard } from "./AdminAccessCard";
import { useToast } from "./ToastProvider";

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function CopySnippetButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label} copied to clipboard`);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this value:", value);
    }
  }

  return (
    <button type="button" className="btn sm" onClick={() => void copy()}>
      {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}

export function UsersDevicesTab({
  users,
  devices,
  currentEmail,
  onRefresh,
}: {
  users: UserDetail[];
  devices: DeviceAdminItem[];
  currentEmail: string;
  onRefresh: () => Promise<void>;
}) {
  const [newName, setNewName] = useState("");
  const [dailyBudget, setDailyBudget] = useState("");
  const [pairUserId, setPairUserId] = useState("");
  const [suggestedDevice, setSuggestedDevice] = useState("");
  const [generatedPairing, setGeneratedPairing] = useState<PairingCodeCreateResponse | null>(null);
  const [generatingPairing, setGeneratingPairing] = useState(false);
  const { error, run, clear: clearError } = useActionError();
  const toast = useToast();

  const activeUsers = users.filter((u) => u.active);
  const defaultPairUserId = (activeUsers.find((u) => u.role !== "admin") ?? activeUsers[0])?.id ?? "";
  const activeDevicesCount = devices.filter((d) => d.status === "active").length;
  const revokedDevicesCount = devices.filter((d) => d.status !== "active").length;

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = await run(() =>
      api.createUser({
        display_name: newName.trim(),
        role: "member",
        daily_credit_budget: dailyBudget.trim() ? dailyBudget.trim() : null,
      }),
    );
    if (created) {
      const createdName = newName.trim();
      setNewName("");
      setDailyBudget("");
      await onRefresh();
      toast.success(`Added team member ${createdName}`);
    }
  }

  async function handleGeneratePairing(e: React.FormEvent) {
    e.preventDefault();
    const target = pairUserId || defaultPairUserId;
    if (!target) return;
    clearError();
    setGeneratedPairing(null);
    setGeneratingPairing(true);
    await run(async () => {
      const res = await api.createPairingCode({
        target_user_id: target,
        suggested_device_name: suggestedDevice.trim() || undefined,
      });
      setGeneratedPairing(res);
      setSuggestedDevice("");
      toast.success(`Pairing code generated for ${res.target_user_name}`);
    });
    setGeneratingPairing(false);
  }

  async function handleReassign(deviceId: string, newUserId: string) {
    const reason = window.prompt("Reason for reassigning device (logged to audit history):");
    if (!reason || !reason.trim()) return;
    const saved = await run(() => api.updateDevice(deviceId, { user_id: newUserId, reason: reason.trim() }));
    if (saved) {
      await onRefresh();
      toast.success("Device reassigned");
    }
  }

  async function handleRevoke(deviceId: string) {
    if (!window.confirm("Revoke this device token immediately?")) return;
    const saved = await run(() => api.updateDevice(deviceId, { status: "revoked", reason: "Revoked by admin" }));
    if (saved) {
      await onRefresh();
      toast.info("Device token revoked");
    }
  }

  async function handleToggleActive(user: UserDetail) {
    const saved = await run(() => api.updateUser(user.id, { active: !user.active }));
    if (saved) {
      await onRefresh();
      toast.info(`${user.display_name} ${user.active ? "deactivated" : "activated"}`);
    }
  }

  async function handleDeleteUser(userId: string, displayName: string) {
    if (
      !window.confirm(
        `Permanently delete ${displayName}? This works only when the user has no devices or accounting history.`,
      )
    )
      return;
    const deleted = await run(() => api.deleteUser(userId));
    if (deleted) {
      await onRefresh();
      toast.info(`Deleted ${displayName}`);
    }
  }

  return (
    <div className="section-stack">
      {error && <div className="alert err">{error}</div>}

      {/* Top 12-Col Row: Team Members (7) + 1-Click Device Pairing (5) */}
      <section className="grid-12">
        <article className="card flush col-span-7">
          <header className="card-header">
            <h2 className="card-title">Team Members</h2>
            <span className="kpi-sub tabular">{users.length} members</span>
          </header>

          <form className="card-sub-bar form-row" onSubmit={handleCreateUser}>
            <input
              placeholder="Display name (e.g. Priya)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              style={{ flex: 1, minWidth: 160 }}
            />
            <input
              placeholder="Daily soft budget"
              type="number"
              min="0"
              className="mono"
              value={dailyBudget}
              onChange={(e) => setDailyBudget(e.target.value)}
              style={{ width: 150 }}
            />
            <button className="btn primary" type="submit">
              Add User
            </button>
          </form>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Member Name</th>
                  <th>Role</th>
                  <th className="num">Active Devices</th>
                  <th>Status</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span className={`avatar ${u.role === "admin" ? "admin" : ""}`}>
                          {getInitials(u.display_name)}
                        </span>
                        <span style={{ fontWeight: 500 }}>{u.display_name}</span>
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${u.role === "admin" ? "crimson" : ""}`}>{u.role}</span>
                    </td>
                    <td className="num mono">{u.device_count}</td>
                    <td>
                      <span className={`badge ${u.active ? "ok" : "err"}`}>{u.active ? "Active" : "Inactive"}</span>
                    </td>
                    <td className="num">
                      {u.role !== "admin" ? (
                        <div className="form-row" style={{ justifyContent: "flex-end", gap: 6 }}>
                          <button type="button" className="btn sm ghost" onClick={() => void handleToggleActive(u)}>
                            {u.active ? "Deactivate" : "Activate"}
                          </button>
                          <button
                            type="button"
                            className="btn sm danger"
                            onClick={() => void handleDeleteUser(u.id, u.display_name)}
                          >
                            Delete
                          </button>
                        </div>
                      ) : (
                        <span style={{ color: "var(--text-muted)" }}>—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <article className="card col-span-5" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="header-bar">
            <h2 className="card-title">1-Click Device Pairing</h2>
            <QrCode size={18} color="#f43f5e" />
          </div>

          <form
            onSubmit={handleGeneratePairing}
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}
          >
            <label className="field">
              <span>Target Member</span>
              <select value={pairUserId || defaultPairUserId} onChange={(e) => setPairUserId(e.target.value)}>
                {activeUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Suggested Device Name</span>
              <input
                placeholder="e.g. Studio PC 2"
                value={suggestedDevice}
                onChange={(e) => setSuggestedDevice(e.target.value)}
              />
            </label>
            <button
              className="btn primary full"
              type="submit"
              disabled={generatingPairing}
              style={{ gridColumn: "span 2", marginTop: 4 }}
            >
              {generatingPairing ? "Generating…" : "Generate Code"}
            </button>
          </form>

          {generatedPairing ? (
            <div className="notice view-enter" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="header-bar">
                <div>
                  <div className="kpi-sub">For {generatedPairing.target_user_name}</div>
                  <div className="mono" style={{ fontSize: 16, fontWeight: 600, color: "var(--on-surface)" }}>
                    {generatedPairing.pairing_code}
                  </div>
                </div>
                <CopySnippetButton value={generatedPairing.pairing_code} label="Copy" />
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "6px 10px",
                  borderRadius: 6,
                  background: "var(--surface-sidebar)",
                  border: "1px solid var(--border-card)",
                }}
              >
                <span
                  className="mono"
                  style={{
                    fontSize: 11.5,
                    color: "var(--text-secondary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {generatedPairing.pairing_bundle}
                </span>
                <CopySnippetButton value={generatedPairing.pairing_bundle} label="Copy Bundle" />
              </div>

              <div className="kpi-sub">1. Open Extension Options → 2. Paste Bundle → 3. Click Pair</div>
            </div>
          ) : (
            <p className="kpi-sub" style={{ margin: 0 }}>
              Select a member and generate a one-time pairing bundle to link their browser installation.
            </p>
          )}
        </article>
      </section>

      {/* Middle Full-Width Card: Admin Access (Invite-Only) */}
      <ScrollReveal delay={60}>
        <AdminAccessCard users={users} currentEmail={currentEmail} />
      </ScrollReveal>

      {/* Bottom Full-Width Card: Registered Chrome Installations */}
      <ScrollReveal delay={80}>
      <section className="card flush" aria-label="Registered Chrome Installations">
        <header className="card-header">
          <h2 className="card-title">Registered Chrome Installations</h2>
          <span className="kpi-sub tabular">
            {activeDevicesCount} active · {revokedDevicesCount} revoked
          </span>
        </header>

        {devices.length === 0 ? (
          <div className="card-body">
            <p className="kpi-sub" style={{ margin: 0 }}>
              No paired browser installations yet.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Device Name</th>
                  <th>Assigned User</th>
                  <th>Device UUID</th>
                  <th>Status</th>
                  <th>Last Seen (IST)</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {devices.map((d) => {
                  const isRevoked = d.status !== "active";
                  return (
                    <tr key={d.id} className={isRevoked ? "row-dimmed" : undefined}>
                      <td style={{ fontWeight: 500 }}>{d.device_name}</td>
                      <td>
                        {isRevoked ? (
                          <span>{d.user_display_name}</span>
                        ) : (
                          <select
                            aria-label={`Assigned user for ${d.device_name}`}
                            value={d.user_id}
                            onChange={(e) => void handleReassign(d.id, e.target.value)}
                            style={{ padding: "5px 10px", fontSize: 12.5 }}
                          >
                            {users
                              .filter((u) => u.active || u.id === d.user_id)
                              .map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.display_name}
                                </option>
                              ))}
                          </select>
                        )}
                      </td>
                      <td className="mono" style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                        {d.device_uuid.slice(0, 14)}…
                      </td>
                      <td>
                        {d.status === "active" ? (
                          <span className={`badge ${d.is_online ? "ok" : ""}`}>
                            <span className={`status-dot ${d.is_online ? "ok" : "muted"}`} />
                            {d.is_online ? "Online" : "Offline"}
                          </span>
                        ) : (
                          <span className="badge err">{d.status}</span>
                        )}
                      </td>
                      <td className="tabular" style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                        {d.last_seen_at ? formatDateTimeInIndia(d.last_seen_at) : "Never"}
                      </td>
                      <td className="num">
                        {d.status === "active" ? (
                          <button type="button" className="btn sm danger" onClick={() => void handleRevoke(d.id)}>
                            Revoke
                          </button>
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </ScrollReveal>
    </div>
  );
}
