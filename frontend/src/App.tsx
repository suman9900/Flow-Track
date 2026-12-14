import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowUp,
  BarChart3,
  History,
  Keyboard,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  Scale,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  api,
  getToken,
  onUnauthorized,
  PASSWORD_CHANGE_REQUIRED,
  setToken,
  type AdminEventItem,
  type AuditLogItem,
  type AuthSession,
  type BalanceSnapshotOut,
  type DashboardSummaryResponse,
  type DeviceAdminItem,
  type LearnedPriceItem,
  type PriceChartItem,
  type ReconciliationOut,
  type SetupStatus,
  type UserDetail,
  type UserTrackRecord,
} from "./api/client";
import { AuditLogTab } from "./components/AuditLogTab";
import { AuthPage, ChangePasswordForm, ForcedPasswordChangeScreen } from "./components/AuthScreens";
import { EventsTab } from "./components/EventsTab";
import { OverviewTab } from "./components/OverviewTab";
import { ReconciliationTab } from "./components/ReconciliationTab";
import { useToast } from "./components/ToastProvider";
import { UsersDevicesTab } from "./components/UsersDevicesTab";
import { useInteractiveSurface, useScrollState } from "./utils/motion";

export type TabId = "overview" | "users" | "events" | "reconciliation" | "audit";

export interface EventsNavigationPreset {
  userId?: string;
  onlyUnpriced?: boolean;
  status?: string;
  nonce: number;
}

const VALID_TABS: readonly TabId[] = ["overview", "users", "events", "reconciliation", "audit"];

const NAV_ITEMS: { id: TabId; icon: LucideIcon }[] = [
  { id: "overview", icon: BarChart3 },
  { id: "users", icon: Laptop },
  { id: "events", icon: Activity },
  { id: "reconciliation", icon: Scale },
  { id: "audit", icon: History },
];

const TAB_TITLES: Record<TabId, string> = {
  overview: "Overview",
  users: "Users & Devices",
  events: "Events Ledger",
  reconciliation: "Reconciliation",
  audit: "Audit Log",
};

const TAB_SUBTITLES: Record<TabId, string> = {
  overview: "Shared Google Flow credit ledger · IST (UTC+05:30)",
  users: "Team members, 1-click pairing bundles, and admin access · IST (UTC+05:30)",
  events: "Individual user track record, daily credits, and generation events · IST (UTC+05:30)",
  reconciliation: "Shared account balance snapshots and pro-rata variance · IST (UTC+05:30)",
  audit: "Immutable security, pricing, and device audit trail · IST (UTC+05:30)",
};

function readTabFromHash(): TabId {
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  return (VALID_TABS as readonly string[]).includes(raw) ? (raw as TabId) : "overview";
}

function BrandShield({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 6L12 3L20 6V12C20 16.97 16.58 21.42 12 22.5C7.42 21.42 4 16.97 4 12V6Z"
        stroke="#E11D48"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M9 12L11 14L15.5 9.5"
        stroke="#F43F5E"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function App() {
  const [authed, setAuthed] = useState(Boolean(getToken()));
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [setupInfo, setSetupInfo] = useState<SetupStatus | null>(null);
  const [loginError, setLoginError] = useState("");
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const toast = useToast();
  const scroll = useScrollState();
  useInteractiveSurface();

  const [tab, setTab] = useState<TabId>(readTabFromHash);
  const [eventsPreset, setEventsPreset] = useState<EventsNavigationPreset | null>(null);
  const [loading, setLoading] = useState(false);

  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [users, setUsers] = useState<UserDetail[]>([]);
  const [devices, setDevices] = useState<DeviceAdminItem[]>([]);
  const [events, setEvents] = useState<AdminEventItem[]>([]);
  const [snapshots, setSnapshots] = useState<BalanceSnapshotOut[]>([]);
  const [reconciliations, setReconciliations] = useState<ReconciliationOut[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [learnedPrices, setLearnedPrices] = useState<LearnedPriceItem[]>([]);
  const [priceCharts, setPriceCharts] = useState<PriceChartItem[]>([]);
  const [trackRecords, setTrackRecords] = useState<UserTrackRecord[]>([]);

  const navigate = useCallback((nextTab: TabId, preset?: Omit<EventsNavigationPreset, "nonce">) => {
    setTab(nextTab);
    if (nextTab === "events" && preset) {
      setEventsPreset({ ...preset, nonce: Date.now() });
    }
    if (window.location.hash !== `#${nextTab}`) {
      window.history.pushState(null, "", `#${nextTab}`);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const onHash = () => setTab(readTabFromHash());
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
    };
  }, []);

  const loadAll = useCallback(async () => {
    if (!getToken()) {
      setAuthed(false);
      return;
    }
    setLoading(true);
    setLoadError("");
    const results = await Promise.allSettled([
      api.summary(),
      api.users(),
      api.devices(),
      api.events(),
      api.snapshots(),
      api.reconciliations(),
      api.auditLog(),
      api.learnedPrices(),
      api.priceCharts(),
      api.userTrackRecord(),
    ]);
    const [s, u, d, e, sn, rec, aud, lp, pc, tr] = results;
    if (s.status === "fulfilled") setSummary(s.value);
    if (u.status === "fulfilled") setUsers(u.value);
    if (d.status === "fulfilled") setDevices(d.value);
    if (e.status === "fulfilled") setEvents(e.value);
    if (sn.status === "fulfilled") setSnapshots(sn.value);
    if (rec.status === "fulfilled") setReconciliations(rec.value);
    if (aud.status === "fulfilled") setAuditLogs(aud.value);
    if (lp.status === "fulfilled") setLearnedPrices(lp.value);
    if (pc.status === "fulfilled") setPriceCharts(pc.value);
    if (tr.status === "fulfilled") setTrackRecords(tr.value);

    const failure = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failure && getToken()) {
      const message = failure.reason instanceof Error ? failure.reason.message : "Failed to load dashboard data";
      if (message === PASSWORD_CHANGE_REQUIRED) {
        setMustChangePassword(true);
      } else {
        setLoadError(message);
      }
    } else {
      setLastSyncedAt(Date.now());
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    onUnauthorized((message) => {
      setAuthed(false);
      setMustChangePassword(false);
      setShowChangePassword(false);
      setLoginError(message || "Your session expired. Please sign in again.");
    });
    return () => onUnauthorized(null);
  }, []);

  useEffect(() => {
    if (authed) return;
    let cancelled = false;
    setSetupInfo(null);
    api
      .setupStatus()
      .then((info) => !cancelled && setSetupInfo(info))
      .catch((err) => {
        if (cancelled) return;
        setLoginError((prev) => prev || (err instanceof Error ? err.message : "Cannot reach the backend"));
        setSetupInfo({ setup_required: false, setup_token_required: false });
      });
    return () => {
      cancelled = true;
    };
  }, [authed]);

  useEffect(() => {
    if (!authed || adminEmail) return;
    api
      .me()
      .then((me) => setAdminEmail(me.email ?? ""))
      .catch(() => undefined);
  }, [authed, adminEmail]);

  useEffect(() => {
    if (authed && !mustChangePassword) {
      void loadAll();
    }
  }, [authed, mustChangePassword, loadAll]);

  useEffect(() => {
    if (!showChangePassword && !showShortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowChangePassword(false);
        setShowShortcuts(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showChangePassword, showShortcuts]);

  // Live auto-refresh every 30s when Live Sync is enabled and tab is visible
  useEffect(() => {
    if (!authed || mustChangePassword || !autoRefresh) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadAll();
      }
    }, 30_000);
    return () => window.clearInterval(id);
  }, [authed, mustChangePassword, autoRefresh, loadAll]);

  // Update relative "Updated Xs ago" clock
  useEffect(() => {
    if (!authed || !lastSyncedAt) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, [authed, lastSyncedAt]);

  // Keyboard shortcuts for snappy navigation (ignored when typing in form controls)
  useEffect(() => {
    if (!authed || mustChangePassword) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key >= "1" && e.key <= "5") {
        const next = VALID_TABS[Number(e.key) - 1];
        if (next) {
          e.preventDefault();
          navigate(next);
        }
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        void loadAll().then(() => toast.info("Dashboard synced"));
      } else if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (e.key === "?") {
        e.preventDefault();
        setShowShortcuts((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authed, mustChangePassword, navigate, loadAll, toast]);

  function handleSignedIn(session: AuthSession) {
    setAdminEmail(session.user.email ?? "");
    setMustChangePassword(session.must_change_password);
    setLoginError("");
    setAuthed(true);
    navigate("overview");
    toast.success(`Signed in as ${session.user.display_name}`);
  }

  function handleLogout() {
    setToken(null);
    setAuthed(false);
    setMustChangePassword(false);
    setShowChangePassword(false);
    setShowShortcuts(false);
    setAdminEmail("");
    setLoginError("");
    setLoadError("");
    setTab("overview");
    window.history.replaceState(null, "", "#overview");
    toast.info("Signed out");
  }

  const syncAgeLabel = lastSyncedAt
    ? (() => {
        const sec = Math.max(0, Math.floor((nowTick - lastSyncedAt) / 1000));
        if (sec < 8) return "Just synced";
        if (sec < 60) return `${sec}s ago`;
        return `${Math.floor(sec / 60)}m ago`;
      })()
    : null;

  if (!authed) {
    if (setupInfo === null) {
      return (
        <div className="login-wrap">
          <div className="live-pill">
            <RefreshCw size={14} className="spin" />
            <span>Connecting to Flow Credit Tracker…</span>
          </div>
        </div>
      );
    }
    return (
      <AuthPage
        key={setupInfo.setup_required ? "setup" : "signin"}
        setupRequired={setupInfo.setup_required}
        setupTokenRequired={setupInfo.setup_token_required}
        initialError={loginError}
        onSignedIn={handleSignedIn}
      />
    );
  }

  if (mustChangePassword) {
    return (
      <ForcedPasswordChangeScreen
        email={adminEmail}
        onChanged={() => setMustChangePassword(false)}
        onSignOut={handleLogout}
      />
    );
  }

  return (
    <div className="layout">
      {/* Scroll-linked top crimson progress bar */}
      <div className="scroll-progress-track" aria-hidden="true">
        <div className="scroll-progress-bar" style={{ transform: `scaleX(${scroll.progress})` }} />
      </div>

      <aside className="sidebar">
        <div className="sidebar-top">
          <div className="brand-lockup">
            <span className="brand-shield">
              <BrandShield size={18} />
            </span>
            <div>
              <div className="brand-title">Flow Credit Tracker</div>
              <div className="brand-subtitle">Admin Console</div>
            </div>
          </div>

          <nav className="sidebar-nav" aria-label="Primary Navigation">
            {NAV_ITEMS.map(({ id, icon: Icon }, idx) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                className={`nav-btn ${tab === id ? "active" : ""}`}
                onClick={() => navigate(id)}
              >
                <Icon size={17} />
                <span>{TAB_TITLES[id]}</span>
                <span className="nav-btn-kbd" aria-hidden="true">
                  {idx + 1}
                </span>
              </button>
            ))}
          </nav>
        </div>

        <footer className="sidebar-footer">
          {adminEmail && (
            <div className="sidebar-user">
              <span className="sidebar-user-label">Signed in as</span>
              <span className="sidebar-user-email">{adminEmail}</span>
            </div>
          )}
          <div className="sidebar-footer-actions">
            <button type="button" className="btn sm full ghost" onClick={() => setShowShortcuts(true)}>
              <Keyboard size={14} /> Shortcuts (?)
            </button>
            <button type="button" className="btn sm full" onClick={() => setShowChangePassword(true)}>
              <KeyRound size={14} /> Change Password
            </button>
            <button type="button" className="btn sm full danger" onClick={handleLogout}>
              <LogOut size={14} /> Sign Out
            </button>
          </div>
        </footer>
      </aside>

      <div className="workspace">
        <header className={`topbar ${scroll.isScrolled ? "scrolled" : ""}`}>
          <div>
            <h1 className="topbar-title">{TAB_TITLES[tab]}</h1>
            <p className="topbar-sub">{TAB_SUBTITLES[tab]}</p>
          </div>
          <div className="topbar-right">
            {syncAgeLabel && <span className="sync-age">{syncAgeLabel}</span>}
            <button
              type="button"
              className={`live-pill ${autoRefresh ? "" : "paused"}`}
              aria-pressed={autoRefresh}
              title={autoRefresh ? "Auto-refresh every 30s (click to pause)" : "Auto-refresh paused (click to resume)"}
              onClick={() => {
                setAutoRefresh((prev) => {
                  const next = !prev;
                  toast.info(next ? "Live Sync enabled (every 30s)" : "Live Sync paused");
                  return next;
                });
              }}
            >
              <span className={`live-dot ${autoRefresh ? "" : "paused"}`} aria-hidden="true" />
              <span>{autoRefresh ? "Live Sync" : "Sync Paused"}</span>
            </button>
            <button
              type="button"
              className="btn btn-refresh"
              onClick={() => void loadAll().then(() => toast.info("Dashboard synced"))}
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? "spin" : ""} />
              <span>{loading ? "Refreshing…" : "Refresh"}</span>
            </button>
          </div>
        </header>

        <main className="main-content">
          {loadError && (
            <div className="alert err" role="alert">
              {loadError}
            </div>
          )}

          <div key={tab} className="view-enter">
            {tab === "overview" &&
              (summary ? (
                <OverviewTab
                  summary={summary}
                  events={events}
                  learnedPrices={learnedPrices}
                  priceCharts={priceCharts}
                  onRefresh={loadAll}
                  onNavigate={navigate}
                />
              ) : (
                !loadError && <p className="kpi-sub">Loading dashboard…</p>
              ))}
            {tab === "users" && (
              <UsersDevicesTab users={users} devices={devices} currentEmail={adminEmail} onRefresh={loadAll} />
            )}
            {tab === "events" && (
              <EventsTab
                events={events}
                users={users}
                trackRecords={trackRecords}
                preset={eventsPreset}
                onRefresh={loadAll}
              />
            )}
            {tab === "reconciliation" && (
              <ReconciliationTab
                snapshots={snapshots}
                devices={devices}
                reconciliations={reconciliations}
                onRefresh={loadAll}
              />
            )}
            {tab === "audit" && <AuditLogTab logs={auditLogs} />}
          </div>
        </main>
      </div>

      {showChangePassword && (
        <div className="modal-backdrop" onClick={() => setShowChangePassword(false)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Change password"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h3 className="card-title">Change Password</h3>
                <div className="kpi-sub">{adminEmail}</div>
              </div>
              <button
                type="button"
                className="btn sm ghost"
                aria-label="Close dialog"
                onClick={() => setShowChangePassword(false)}
              >
                <X size={16} />
              </button>
            </div>
            <ChangePasswordForm
              email={adminEmail}
              forced={false}
              onChanged={() => {
                setShowChangePassword(false);
                toast.success("Password updated successfully");
              }}
              onCancel={() => setShowChangePassword(false)}
            />
          </div>
        </div>
      )}

      {showShortcuts && (
        <div className="modal-backdrop" onClick={() => setShowShortcuts(false)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h3 className="card-title">Keyboard Shortcuts</h3>
                <div className="kpi-sub">Quick navigation across the admin console</div>
              </div>
              <button
                type="button"
                className="btn sm ghost"
                aria-label="Close shortcuts"
                onClick={() => setShowShortcuts(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div>
              <div className="shortcut-row">
                <span>Switch to Overview → Audit Log</span>
                <span className="form-row" style={{ gap: 4 }}>
                  <kbd className="kbd-chip">1</kbd>–<kbd className="kbd-chip">5</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>Refresh dashboard data</span>
                <kbd className="kbd-chip">R</kbd>
              </div>
              <div className="shortcut-row">
                <span>Scroll smoothly to top</span>
                <kbd className="kbd-chip">T</kbd>
              </div>
              <div className="shortcut-row">
                <span>Focus search (Audit Log)</span>
                <kbd className="kbd-chip">/</kbd>
              </div>
              <div className="shortcut-row">
                <span>Toggle shortcuts dialog</span>
                <kbd className="kbd-chip">?</kbd>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Scroll-to-Top Button */}
      <button
        type="button"
        className={`fab-top ${scroll.showBackToTop ? "visible" : ""}`}
        aria-label="Scroll back to top"
        title="Back to top (T)"
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      >
        <ArrowUp size={18} />
      </button>
    </div>
  );
}

export default App;
