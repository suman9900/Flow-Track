import { useState } from "react";
import { api, type DeviceAdminItem, type PairingCodeCreateResponse, type UserDetail } from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";

export function UsersDevicesTab({
  users,
  devices,
  onRefresh,
}: {
  users: UserDetail[];
  devices: DeviceAdminItem[];
  onRefresh: () => Promise<void>;
}) {
  const [newName, setNewName] = useState("");
  const [dailyBudget, setDailyBudget] = useState("");
  const [pairUserId, setPairUserId] = useState(users[0]?.id ?? "");
  const [suggestedDevice, setSuggestedDevice] = useState("");
  const [generatedPairing, setGeneratedPairing] = useState<PairingCodeCreateResponse | null>(null);
  const [generatingPairing, setGeneratingPairing] = useState(false);
  const [error, setError] = useState("");

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setError("");
    try {
      await api.createUser({
        display_name: newName.trim(),
        role: "member",
        daily_credit_budget: dailyBudget.trim() ? dailyBudget.trim() : null,
      });
      setNewName("");
      setDailyBudget("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  }

  async function handleGeneratePairing(e: React.FormEvent) {
    e.preventDefault();
    const target = pairUserId || users[0]?.id;
    if (!target) return;
    setError("");
    setGeneratedPairing(null);
    setGeneratingPairing(true);
    try {
      const res = await api.createPairingCode({
        target_user_id: target,
        suggested_device_name: suggestedDevice.trim() || undefined,
      });
      setGeneratedPairing(res);
      setSuggestedDevice("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate pairing code");
    } finally {
      setGeneratingPairing(false);
    }
  }

  async function handleReassign(deviceId: string, newUserId: string) {
    const reason = window.prompt("Reason for reassigning device (logged to audit history):");
    if (!reason) return;
    await api.updateDevice(deviceId, { user_id: newUserId, reason });
    await onRefresh();
  }

  async function handleRevoke(deviceId: string) {
    if (!window.confirm("Revoke this device token immediately?")) return;
    await api.updateDevice(deviceId, { status: "revoked", reason: "Revoked by admin" });
    await onRefresh();
  }

  async function handleDeleteUser(userId: string, displayName: string) {
    if (!window.confirm(`Permanently delete ${displayName}? This works only when the user has no devices or accounting history.`)) return;
    setError("");
    try {
      await api.deleteUser(userId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
    }
  }

  return (
    <div>
      {error && <div className="badge err" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="grid-2">
        <div className="card">
          <h3>Add Team Member</h3>
          <form className="form-row" onSubmit={handleCreateUser}>
            <input
              placeholder="Display name (e.g. Priya)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              placeholder="Daily soft budget (optional)"
              type="number"
              value={dailyBudget}
              onChange={(e) => setDailyBudget(e.target.value)}
            />
            <button className="btn primary" type="submit">Add User</button>
          </form>

          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Devices</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>{u.display_name}</td>
                  <td>{u.role}</td>
                  <td>{u.device_count}</td>
                  <td>
                    <span className={`badge ${u.active ? "ok" : "err"}`}>
                      {u.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td>
                    {u.role !== "admin" && (
                      <>
                        <button
                          className="btn sm"
                          onClick={async () => {
                            await api.updateUser(u.id, { active: !u.active });
                            await onRefresh();
                          }}
                        >
                          {u.active ? "Deactivate" : "Activate"}
                        </button>
                        <button
                          className="btn sm danger"
                          onClick={async () => handleDeleteUser(u.id, u.display_name)}
                          style={{ marginLeft: 8 }}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>Generate 1-Click Device Pairing</h3>
          <form className="form-row" onSubmit={handleGeneratePairing}>
            <select value={pairUserId || users[0]?.id || ""} onChange={(e) => setPairUserId(e.target.value)}>
              {users.filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>{u.display_name}</option>
              ))}
            </select>
            <input
              placeholder="Suggested device name (e.g. Studio PC 2)"
              value={suggestedDevice}
              onChange={(e) => setSuggestedDevice(e.target.value)}
            />
            <button className="btn primary" type="submit" disabled={generatingPairing}>
              {generatingPairing ? "Generating..." : "Generate Code"}
            </button>
          </form>

          {generatedPairing && (
            <div className="notice">
              <div>
                <strong>For {generatedPairing.target_user_name}</strong> — Code:{" "}
                <code className="mono">{generatedPairing.pairing_code}</code>
              </div>
              <div style={{ marginTop: 8 }}>
                <span>1-Click Pairing Bundle (paste in Extension Options):</span>
                <textarea
                  readOnly
                  rows={2}
                  style={{ width: "100%", marginTop: 4 }}
                  value={generatedPairing.pairing_bundle}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <h3>Registered Chrome Installations ({devices.length})</h3>
        <table>
          <thead>
            <tr>
              <th>Device Name</th>
              <th>Assigned User</th>
              <th>Device UUID</th>
              <th>Status</th>
              <th>Last Seen</th>
              <th>Reassign / Revoke</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <tr key={d.id}>
                <td>{d.device_name}</td>
                <td>{d.user_display_name}</td>
                <td className="mono">{d.device_uuid.slice(0, 12)}...</td>
                <td>
                  <span className={`badge ${d.status === "active" ? (d.is_online ? "ok" : "") : "err"}`}>
                    {d.status === "active" ? (d.is_online ? "Online" : "Offline") : d.status}
                  </span>
                </td>
                <td>{d.last_seen_at ? formatDateTimeInIndia(d.last_seen_at) : "Never"}</td>
                <td className="form-row" style={{ marginBottom: 0 }}>
                  <select
                    value={d.user_id}
                    onChange={(e) => void handleReassign(d.id, e.target.value)}
                  >
                    {users.filter((u) => u.active).map((u) => (
                      <option key={u.id} value={u.id}>{u.display_name}</option>
                    ))}
                  </select>
                  {d.status === "active" && (
                    <button className="btn sm danger" onClick={() => void handleRevoke(d.id)}>
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
