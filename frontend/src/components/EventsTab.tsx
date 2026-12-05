import { useState } from "react";
import { api, getToken, type AdminEventItem, type UserDetail } from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";

export function EventsTab({
  events,
  users,
  onRefresh,
}: {
  events: AdminEventItem[];
  users: UserDetail[];
  onRefresh: () => Promise<void>;
}) {
  const [userFilter, setUserFilter] = useState("");
  const [onlyUnpriced, setOnlyUnpriced] = useState(false);

  const filtered = events.filter((ev) => {
    if (userFilter && ev.user_id !== userFilter) return false;
    if (onlyUnpriced && !(ev.estimate?.needs_rate_review ?? true)) return false;
    return true;
  });

  async function handleExportCsv() {
    const token = getToken();
    const resp = await fetch(api.exportCsvUrl(), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "flow_credit_report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleManualCorrect(ev: AdminEventItem) {
    const net = window.prompt(
      "Enter corrected net credits estimate:",
      ev.estimate?.net_estimate ?? "0",
    );
    if (net === null) return;
    const reason = window.prompt("Reason for manual override (required for audit log):");
    if (!reason || reason.trim().length < 3) return;
    await api.correctEvent(ev.id, { manual_net_estimate: net, reason });
    await onRefresh();
  }

  return (
    <div className="card">
      <div className="header-bar" style={{ marginBottom: 12 }}>
        <div className="form-row" style={{ marginBottom: 0 }}>
          <select value={userFilter} onChange={(e) => setUserFilter(e.target.value)}>
            <option value="">All Team Members</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.display_name}</option>
            ))}
          </select>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={onlyUnpriced}
              onChange={(e) => setOnlyUnpriced(e.target.checked)}
            />
            Needs Rate Review Only
          </label>
        </div>
        <button className="btn primary" onClick={() => void handleExportCsv()}>
          Export CSV
        </button>
      </div>

      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>User / Device</th>
            <th>Model / Mode</th>
            <th>Project Tag</th>
            <th>Status</th>
            <th>Est. Credits</th>
            <th>Flags</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {filtered.map((ev) => (
            <tr key={ev.id}>
              <td>{formatDateTimeInIndia(ev.detected_at)}</td>
              <td>
                <strong>{ev.user_display_name}</strong>
                <div className="kpi-sub">{ev.device_name}</div>
              </td>
              <td>
                {ev.model || ev.event_type}
                <div className="kpi-sub">{ev.mode || "—"}</div>
              </td>
              <td>{ev.project_tag || "—"}</td>
              <td>
                <span className={`badge ${ev.status === "completed" ? "ok" : ev.status === "failed" ? "err" : "warn"}`}>
                  {ev.status}
                </span>
              </td>
              <td>
                {ev.estimate?.net_estimate !== null && ev.estimate?.net_estimate !== undefined
                  ? Number(ev.estimate.net_estimate).toFixed(2)
                  : "Unpriced"}
              </td>
              <td>
                {ev.estimate?.needs_rate_review && <span className="badge warn">Needs Rate</span>}{" "}
                {ev.concurrent_window && <span className="badge">Concurrent</span>}{" "}
                {ev.source === "simulated" && <span className="badge">Simulated</span>}
              </td>
              <td>
                <button className="btn sm" onClick={() => void handleManualCorrect(ev)}>
                  Override
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
