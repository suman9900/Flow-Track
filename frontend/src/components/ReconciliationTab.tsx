import { useState } from "react";
import {
  api,
  type BalanceSnapshotOut,
  type DeviceAdminItem,
  type ReconciliationOut,
} from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";
import { AnimatedNumber, Collapsible, ScrollReveal } from "../utils/motion";
import { useActionError } from "../utils/useActionError";
import { useToast } from "./ToastProvider";

export function ReconciliationTab({
  snapshots,
  devices,
  reconciliations,
  onRefresh,
}: {
  snapshots: BalanceSnapshotOut[];
  devices: DeviceAdminItem[];
  reconciliations: ReconciliationOut[];
  onRefresh: () => Promise<void>;
}) {
  const [snapBalance, setSnapBalance] = useState("");
  const [snapAccountLabel, setSnapAccountLabel] = useState("");
  const [snapSource, setSnapSource] = useState("official_google_one");
  const [snapNote, setSnapNote] = useState("");

  const [startSnapId, setStartSnapId] = useState("");
  const [endSnapId, setEndSnapId] = useState("");
  const [showProRata, setShowProRata] = useState(true);
  const { error, run } = useActionError();
  const toast = useToast();

  const latestDeviceBalances = new Map<string, BalanceSnapshotOut>();
  for (const snapshot of snapshots) {
    if (snapshot.source === "ui_observed" && snapshot.device_id && !latestDeviceBalances.has(snapshot.device_id)) {
      latestDeviceBalances.set(snapshot.device_id, snapshot);
    }
  }

  async function handleCreateSnapshot(e: React.FormEvent) {
    e.preventDefault();
    if (!snapBalance.trim() || !snapAccountLabel.trim()) return;
    const saved = await run(() =>
      api.createSnapshot({
        balance: snapBalance.trim(),
        account_label: snapAccountLabel.trim(),
        source: snapSource,
        evidence_note: snapNote.trim() || undefined,
      }),
    );
    if (saved) {
      setSnapBalance("");
      setSnapNote("");
      await onRefresh();
      toast.success("Balance snapshot recorded");
    }
  }

  async function handleRunReconciliation(e: React.FormEvent) {
    e.preventDefault();
    if (!startSnapId || !endSnapId) return;
    const saved = await run(() =>
      api.createReconciliation({
        start_snapshot_id: startSnapId,
        end_snapshot_id: endSnapId,
      }),
    );
    if (saved) {
      await onRefresh();
      toast.success("Reconciliation run completed");
    }
  }

  return (
    <div className="section-stack">
      {error && <div className="alert err">{error}</div>}

      {/* Top Card: Latest Balance Observed on Each Device */}
      <section className="card flush" aria-label="Latest Balance Observed on Each Device">
        <header className="card-header">
          <div>
            <h2 className="card-title">Latest Balance Observed on Each Device</h2>
            <div className="kpi-sub">
              Devices share one Google account balance. Each row shows what that device last observed.
            </div>
          </div>
        </header>

        {devices.length === 0 ? (
          <div className="card-body">
            <p className="kpi-sub" style={{ margin: 0 }}>
              No paired devices yet.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Device Name</th>
                  <th className="num">Latest Visible Balance</th>
                  <th>Observed At (IST)</th>
                  <th>Device Status</th>
                </tr>
              </thead>
              <tbody>
                {devices.map((device) => {
                  const snapshot = latestDeviceBalances.get(device.id);
                  return (
                    <tr key={device.id}>
                      <td style={{ fontWeight: 500 }}>{device.device_name}</td>
                      <td className="num tabular" style={{ fontSize: 15, fontWeight: 600 }}>
                        {snapshot ? (
                          Number(snapshot.balance).toLocaleString()
                        ) : (
                          <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>Not observed yet</span>
                        )}
                      </td>
                      <td className="tabular" style={{ color: "var(--text-secondary)" }}>
                        {snapshot ? formatDateTimeInIndia(snapshot.observed_at) : "—"}
                      </td>
                      <td>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 7,
                            fontSize: 12.5,
                            fontWeight: 500,
                            color: device.is_online ? "var(--success)" : "var(--text-muted)",
                          }}
                        >
                          <span className={`status-dot ${device.is_online ? "ok" : "muted"}`} />
                          {device.is_online ? "Online" : "Offline"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Middle Card: Shared Account Balance Snapshot History */}
      <ScrollReveal delay={60}>
      <section className="card flush" aria-label="Shared Account Balance Snapshot History">
        <header className="card-header">
          <h2 className="card-title">Shared Account Balance Snapshot History</h2>
          <span className="badge tabular">{snapshots.length} snapshots</span>
        </header>

        <form className="card-sub-bar form-row" onSubmit={handleCreateSnapshot}>
          <input
            placeholder="Account name or email"
            value={snapAccountLabel}
            onChange={(e) => setSnapAccountLabel(e.target.value)}
            style={{ width: 220 }}
            required
          />
          <input
            placeholder="Balance"
            type="number"
            step="0.01"
            min="0"
            className="mono"
            value={snapBalance}
            onChange={(e) => setSnapBalance(e.target.value)}
            style={{ width: 120 }}
            required
          />
          <select value={snapSource} onChange={(e) => setSnapSource(e.target.value)}>
            <option value="official_google_one">Official Google One</option>
            <option value="manual_admin">Manual Admin</option>
            <option value="csv_import">CSV Import</option>
          </select>
          <input
            placeholder="Evidence note"
            value={snapNote}
            onChange={(e) => setSnapNote(e.target.value)}
            style={{ flex: 1, minWidth: 180 }}
          />
          <button className="btn primary" type="submit">
            Record Snapshot
          </button>
        </form>

        {snapshots.length === 0 ? (
          <div className="card-body">
            <p className="kpi-sub" style={{ margin: 0 }}>
              No balance snapshots recorded yet.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Observed At (IST)</th>
                  <th className="num">Balance</th>
                  <th>Account / Source</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.id}>
                    <td className="tabular" style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                      {formatDateTimeInIndia(s.observed_at)}
                    </td>
                    <td className="num tabular" style={{ fontSize: 15, fontWeight: 600 }}>
                      {Number(s.balance).toLocaleString()}
                    </td>
                    <td>
                      <span className="badge">
                        {s.account_label === "shared_google_account" || s.account_label === "Official Google One"
                          ? "Identity not captured"
                          : s.account_label}
                      </span>
                      <div className="kpi-sub">{s.source}</div>
                    </td>
                    <td style={{ color: "var(--text-secondary)" }}>{s.evidence_note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </ScrollReveal>

      {/* Bottom Card: Account Reconciliation Runs */}
      <ScrollReveal delay={80}>
      <section className="card" aria-label="Account Reconciliation Runs" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <header className="header-bar">
          <h2 className="card-title">Account Reconciliation Runs</h2>
          <label className="toggle-label" onClick={() => setShowProRata((v) => !v)}>
            <span>Show Derived Pro-Rata User Share</span>
            <span
              role="switch"
              aria-checked={showProRata}
              tabIndex={0}
              className={`toggle-switch ${showProRata ? "on" : ""}`}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  setShowProRata((v) => !v);
                }
              }}
            >
              <span className="toggle-knob" />
            </span>
          </label>
        </header>

        <form className="form-row" onSubmit={handleRunReconciliation}>
          <select
            aria-label="Start Snapshot"
            value={startSnapId}
            onChange={(e) => setStartSnapId(e.target.value)}
            style={{ flex: 1, minWidth: 220 }}
          >
            <option value="">Select Start Snapshot…</option>
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                Start: {formatDateTimeInIndia(s.observed_at)} — {Number(s.balance).toLocaleString()}
              </option>
            ))}
          </select>
          <select
            aria-label="End Snapshot"
            value={endSnapId}
            onChange={(e) => setEndSnapId(e.target.value)}
            style={{ flex: 1, minWidth: 220 }}
          >
            <option value="">Select End Snapshot…</option>
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                End: {formatDateTimeInIndia(s.observed_at)} — {Number(s.balance).toLocaleString()}
              </option>
            ))}
          </select>
          <button className="btn primary" type="submit" disabled={!startSnapId || !endSnapId}>
            Run Reconciliation
          </button>
        </form>

        {reconciliations.length === 0 ? (
          <p className="kpi-sub" style={{ margin: 0 }}>
            Select a start and end balance snapshot above to compare actual balance drop against team estimates.
          </p>
        ) : (
          reconciliations.map((rec) => {
            const varianceVal = Number(rec.variance);
            const varianceSign = varianceVal > 0 ? "+" : "";
            return (
              <div key={rec.id} className="card inset view-enter" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div
                  className="header-bar"
                  style={{ paddingBottom: 14, borderBottom: "1px solid var(--border-card)" }}
                >
                  <div className="form-row" style={{ gap: 28 }}>
                    <div>
                      <div className="kpi-label">Actual Delta</div>
                      <div className="tabular" style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>
                        <AnimatedNumber value={Number(rec.actual_delta)} format={(n) => n.toFixed(2)} />
                      </div>
                    </div>
                    <div>
                      <div className="kpi-label">Team Estimated</div>
                      <div className="tabular" style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>
                        <AnimatedNumber value={Number(rec.estimated_delta)} format={(n) => n.toFixed(2)} />
                      </div>
                    </div>
                    <div>
                      <div className="kpi-label">Variance</div>
                      <div
                        className="tabular"
                        style={{
                          fontSize: 22,
                          fontWeight: 700,
                          marginTop: 2,
                          color: varianceVal === 0 ? "var(--success)" : "var(--warning)",
                        }}
                      >
                        {varianceSign}
                        <AnimatedNumber value={varianceVal} format={(n) => n.toFixed(2)} />
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${rec.status === "matched" ? "ok" : "warn"}`}>
                    {rec.status === "matched" ? "Matched" : "Variance Review"}
                  </span>
                </div>

                {rec.pro_rata_shares.length > 0 && (
                  <Collapsible open={showProRata}>
                    <div className="card flush" style={{ borderColor: "var(--border-card)" }}>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Member</th>
                              <th className="num">Estimated Credits</th>
                              <th>Share %</th>
                              <th className="num">Derived Pro-Rata Actual</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rec.pro_rata_shares.map((share) => {
                              const pct = Number(share.share_ratio) * 100;
                              return (
                                <tr key={share.user_id}>
                                  <td style={{ fontWeight: 500 }}>{share.display_name}</td>
                                  <td className="num mono">{Number(share.estimated_credits).toFixed(2)}</td>
                                  <td>
                                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                      <div className="progress-track" style={{ width: 112 }}>
                                        <div className="progress-fill" style={{ width: `${Math.min(100, pct)}%` }} />
                                      </div>
                                      <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                                        {pct.toFixed(1)}%
                                      </span>
                                    </div>
                                  </td>
                                  <td className="num mono" style={{ fontWeight: 600 }}>
                                    {Number(share.derived_pro_rata_actual).toFixed(2)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </Collapsible>
                )}

                <p className="kpi-sub" style={{ margin: 0 }}>
                  Note: Derived pro-rata allocation is an internal estimate based on observed activity, not official
                  Google billing.
                </p>
              </div>
            );
          })
        )}
      </section>
      </ScrollReveal>
    </div>
  );
}
