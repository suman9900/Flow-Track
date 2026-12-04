import { useCallback, useEffect, useState } from "react";
import { Activity, BarChart3, History, Laptop, LogOut, RefreshCw, Scale } from "lucide-react";
import {
  api,
  getToken,
  setToken,
  type AdminEventItem,
  type AuditLogItem,
  type BalanceSnapshotOut,
  type CreditRateOut,
  type DashboardSummaryResponse,
  type DeviceAdminItem,
  type ReconciliationOut,
  type UserDetail,
} from "./api/client";
import { AuditLogTab } from "./components/AuditLogTab";
import { EventsTab } from "./components/EventsTab";
import { OverviewTab } from "./components/OverviewTab";
import { RatesReconciliationTab } from "./components/RatesReconciliationTab";
import { UsersDevicesTab } from "./components/UsersDevicesTab";

type TabId = "overview" | "users" | "events" | "reconciliation" | "audit";

export function App() {
  const [authed, setAuthed] = useState(Boolean(getToken()));
  const [email, setEmail] = useState("admin@example.com");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");

  const [tab, setTab] = useState<TabId>("overview");
  const [loading, setLoading] = useState(false);

  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [users, setUsers] = useState<UserDetail[]>([]);
  const [devices, setDevices] = useState<DeviceAdminItem[]>([]);
  const [events, setEvents] = useState<AdminEventItem[]>([]);
  const [rates, setRates] = useState<CreditRateOut[]>([]);
  const [snapshots, setSnapshots] = useState<BalanceSnapshotOut[]>([]);
  const [reconciliations, setReconciliations] = useState<ReconciliationOut[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const loadAll = useCallback(async () => {
    if (!getToken()) {
      setAuthed(false);
      return;
    }
    setLoading(true);
    try {
      const [s, u, d, e, r, sn, rec, aud] = await Promise.all([
        api.summary(),
        api.users(),
        api.devices(),
        api.events(),
        api.rates(),
        api.snapshots(),
        api.reconciliations(),
        api.auditLog(),
      ]);
      setSummary(s);
      setUsers(u);
      setDevices(d);
      setEvents(e);
      setRates(r);
      setSnapshots(sn);
      setReconciliations(rec);
      setAuditLogs(aud);
      setAuthed(true);
    } catch {
      if (!getToken()) setAuthed(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authed) {
      void loadAll();
    }
  }, [authed, loadAll]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError("");
    try {
      const res = await api.login(email, password);
      setToken(res.access_token);
      setAuthed(true);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Login failed");
    }
  }

  function handleLogout() {
    setToken(null);
    setAuthed(false);
  }

  if (!authed) {
    return (
      <div className="login-wrap">
        <form className="login-card" onSubmit={handleLogin}>
          <h2 style={{ margin: 0 }}>Flow Credit Tracker</h2>
          <p className="kpi-sub" style={{ margin: 0 }}>Admin Console Sign In</p>
          <input
            type="email"
            placeholder="Admin email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {loginError && <div className="badge err">{loginError}</div>}
          <button className="btn primary" type="submit">Sign In</button>
        </form>
      </div>
    );
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">Flow Credit Tracker</div>
        <button className={`nav-btn ${tab === "overview" ? "active" : ""}`} onClick={() => setTab("overview")}>
          <BarChart3 size={16} /> Overview
        </button>
        <button className={`nav-btn ${tab === "users" ? "active" : ""}`} onClick={() => setTab("users")}>
          <Laptop size={16} /> Users & Devices
        </button>
        <button className={`nav-btn ${tab === "events" ? "active" : ""}`} onClick={() => setTab("events")}>
          <Activity size={16} /> Events Ledger
        </button>
        <button className={`nav-btn ${tab === "reconciliation" ? "active" : ""}`} onClick={() => setTab("reconciliation")}>
          <Scale size={16} /> Rates & Reconciliation
        </button>
        <button className={`nav-btn ${tab === "audit" ? "active" : ""}`} onClick={() => setTab("audit")}>
          <History size={16} /> Audit Log
        </button>

        <div style={{ marginTop: "auto" }}>
          <button className="nav-btn" onClick={handleLogout}>
            <LogOut size={16} /> Sign Out
          </button>
        </div>
      </aside>

      <main className="main">
        <div className="header-bar">
          <h2 style={{ margin: 0, textTransform: "capitalize" }}>{tab}</h2>
          <button className="btn" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw size={14} style={{ marginRight: 6, verticalAlign: "middle" }} />
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {tab === "overview" && summary && <OverviewTab summary={summary} />}
        {tab === "users" && <UsersDevicesTab users={users} devices={devices} onRefresh={loadAll} />}
        {tab === "events" && <EventsTab events={events} users={users} onRefresh={loadAll} />}
        {tab === "reconciliation" && (
          <RatesReconciliationTab
            rates={rates}
            snapshots={snapshots}
            devices={devices}
            reconciliations={reconciliations}
            onRefresh={loadAll}
          />
        )}
        {tab === "audit" && <AuditLogTab logs={auditLogs} />}
      </main>
    </div>
  );
}

export default App;
