import { useState } from "react";
import {
  api,
  type BalanceSnapshotOut,
  type CreditRateOut,
  type DeviceAdminItem,
  type ReconciliationOut,
} from "../api/client";

export function RatesReconciliationTab({
  rates,
  snapshots,
  devices,
  reconciliations,
  onRefresh,
}: {
  rates: CreditRateOut[];
  snapshots: BalanceSnapshotOut[];
  devices: DeviceAdminItem[];
  reconciliations: ReconciliationOut[];
  onRefresh: () => Promise<void>;
}) {
  const [model, setModel] = useState("");
  const [mode, setMode] = useState("");
  const [credits, setCredits] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");

  const [snapBalance, setSnapBalance] = useState("");
  const [snapSource, setSnapSource] = useState("official_google_one");
  const [snapNote, setSnapNote] = useState("");

  const [startSnapId, setStartSnapId] = useState("");
  const [endSnapId, setEndSnapId] = useState("");
  const [showProRata, setShowProRata] = useState(true);
  const [feedback, setFeedback] = useState("");
  const latestDeviceBalances = new Map<string, BalanceSnapshotOut>();
  for (const snapshot of snapshots) {
    if (snapshot.source === "ui_observed" && snapshot.device_id && !latestDeviceBalances.has(snapshot.device_id)) {
      latestDeviceBalances.set(snapshot.device_id, snapshot);
    }
  }

  async function handleCreateRate(e: React.FormEvent) {
    e.preventDefault();
    if (!model.trim() || !credits.trim()) return;
    await api.createRate({
      model: model.trim(),
      mode: mode.trim() || null,
      credits_per_output: credits.trim(),
      effective_from: new Date().toISOString(),
      confidence: "observed",
      evidence_url: evidenceUrl.trim() || undefined,
    });
    setModel("");
    setMode("");
    setCredits("");
    setEvidenceUrl("");
    await onRefresh();
  }

  async function handleRecalculate() {
    const res = await api.recalculateEvents();
    setFeedback(`Recalculated ${res.recalculated} previously unpriced event(s).`);
    await onRefresh();
  }

  async function handleCreateSnapshot(e: React.FormEvent) {
    e.preventDefault();
    if (!snapBalance.trim()) return;
    await api.createSnapshot({
      balance: snapBalance.trim(),
      source: snapSource,
      evidence_note: snapNote.trim() || undefined,
    });
    setSnapBalance("");
    setSnapNote("");
    await onRefresh();
  }

  async function handleRunReconciliation(e: React.FormEvent) {
    e.preventDefault();
    if (!startSnapId || !endSnapId) return;
    await api.createReconciliation({
      start_snapshot_id: startSnapId,
      end_snapshot_id: endSnapId,
    });
    await onRefresh();
  }

  return (
    <div>
      {feedback && <div className="notice">{feedback}</div>}

      <div className="grid-2">
        <div className="card">
          <div className="header-bar" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Versioned Credit Rates</h3>
            <button className="btn sm" onClick={() => void handleRecalculate()}>
              Recalculate Unpriced
            </button>
          </div>
          <form className="form-row" onSubmit={handleCreateRate}>
            <input placeholder="Model (e.g. Veo 2)" value={model} onChange={(e) => setModel(e.target.value)} />
            <input placeholder="Mode (optional)" value={mode} onChange={(e) => setMode(e.target.value)} />
            <input
              placeholder="Credits/output"
              type="number"
              step="0.01"
              value={credits}
              onChange={(e) => setCredits(e.target.value)}
            />
            <input placeholder="Evidence URL (optional)" value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} />
            <button className="btn primary" type="submit">Add Rate</button>
          </form>

          <table>
            <thead>
              <tr>
                <th>Model</th>
                <th>Mode</th>
                <th>Credits</th>
                <th>Confidence</th>
              </tr>
            </thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.id}>
                  <td>{r.model}</td>
                  <td>{r.mode || "Any"}</td>
                  <td>{Number(r.credits_per_output).toFixed(2)}</td>
                  <td><span className="badge">{r.confidence}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>Latest Balance Observed on Each Device</h3>
          <p className="kpi-sub">These devices share one Google account balance. Each row shows what that device last observed.</p>
          <table>
            <thead>
              <tr>
                <th>Device</th>
                <th>Latest Visible Balance</th>
                <th>Observed At</th>
                <th>Device Status</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((device) => {
                const snapshot = latestDeviceBalances.get(device.id);
                return (
                  <tr key={device.id}>
                    <td>{device.device_name}</td>
                    <td>{snapshot ? <strong>{Number(snapshot.balance).toLocaleString()}</strong> : "Not observed yet"}</td>
                    <td>{snapshot ? new Date(snapshot.observed_at).toLocaleString() : "—"}</td>
                    <td><span className={`badge ${device.is_online ? "ok" : ""}`}>{device.is_online ? "Online" : "Offline"}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <h3 style={{ marginTop: 24 }}>Shared Account Balance Snapshot History</h3>
          <form className="form-row" onSubmit={handleCreateSnapshot}>
            <input
              placeholder="Account balance"
              type="number"
              step="0.01"
              value={snapBalance}
              onChange={(e) => setSnapBalance(e.target.value)}
            />
            <select value={snapSource} onChange={(e) => setSnapSource(e.target.value)}>
              <option value="official_google_one">Official Google One</option>
              <option value="manual_admin">Manual Admin</option>
              <option value="csv_import">CSV Import</option>
            </select>
            <input placeholder="Evidence note" value={snapNote} onChange={(e) => setSnapNote(e.target.value)} />
            <button className="btn primary" type="submit">Record Snapshot</button>
          </form>

          <table>
            <thead>
              <tr>
                <th>Observed At</th>
                <th>Balance</th>
                <th>Source</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.map((s) => (
                <tr key={s.id}>
                  <td>{new Date(s.observed_at).toLocaleString()}</td>
                  <td><strong>{Number(s.balance).toLocaleString()}</strong></td>
                  <td><span className="badge">{s.source}</span></td>
                  <td>{s.evidence_note || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="header-bar" style={{ marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Account Reconciliation Runs</h3>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={showProRata}
              onChange={(e) => setShowProRata(e.target.checked)}
            />
            Show Derived Pro-Rata User Share
          </label>
        </div>

        <form className="form-row" onSubmit={handleRunReconciliation}>
          <select value={startSnapId} onChange={(e) => setStartSnapId(e.target.value)}>
            <option value="">Select Start Snapshot...</option>
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                {new Date(s.observed_at).toLocaleString()} — {s.balance}
              </option>
            ))}
          </select>
          <select value={endSnapId} onChange={(e) => setEndSnapId(e.target.value)}>
            <option value="">Select End Snapshot...</option>
            {snapshots.map((s) => (
              <option key={s.id} value={s.id}>
                {new Date(s.observed_at).toLocaleString()} — {s.balance}
              </option>
            ))}
          </select>
          <button className="btn primary" type="submit">Run Reconciliation</button>
        </form>

        {reconciliations.map((rec) => (
          <div key={rec.id} className="card" style={{ marginTop: 12, background: "#020617" }}>
            <div className="form-row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <div>
                <strong>Actual Delta:</strong> {Number(rec.actual_delta).toFixed(2)} |{" "}
                <strong>Team Estimated:</strong> {Number(rec.estimated_delta).toFixed(2)} |{" "}
                <strong>Variance:</strong> {Number(rec.variance).toFixed(2)}
              </div>
              <span className={`badge ${rec.status === "matched" ? "ok" : "warn"}`}>{rec.status}</span>
            </div>

            {showProRata && rec.pro_rata_shares.length > 0 && (
              <div>
                <div className="kpi-sub" style={{ marginBottom: 6 }}>
                  Derived pro-rata allocation (internal estimate based on observed activity, not official Google billing):
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Estimated Credits</th>
                      <th>Share %</th>
                      <th>Derived Pro-Rata Actual</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rec.pro_rata_shares.map((share) => (
                      <tr key={share.user_id}>
                        <td>{share.display_name}</td>
                        <td>{Number(share.estimated_credits).toFixed(2)}</td>
                        <td>{(Number(share.share_ratio) * 100).toFixed(1)}%</td>
                        <td><strong>{Number(share.derived_pro_rata_actual).toFixed(2)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
