import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Download, Users, X } from "lucide-react";
import {
  api,
  getToken,
  type AdminEventItem,
  type UserDetail,
  type UserTrackRecord,
} from "../api/client";
import type { EventsNavigationPreset } from "../App";
import { formatDateTimeInIndia, getDateKeyInIndia } from "../utils/date";
import { describeGenerationCredits, formatCreditValue } from "../utils/credits";
import { AnimatedNumber, ScrollReveal } from "../utils/motion";
import { useActionError } from "../utils/useActionError";
import { useToast } from "./ToastProvider";

const EVENT_STATUSES = ["completed", "failed", "cancelled", "initiated", "pending", "unknown"] as const;

export function EventsTab({
  events,
  users,
  trackRecords,
  preset,
  onRefresh,
}: {
  events: AdminEventItem[];
  users: UserDetail[];
  trackRecords: UserTrackRecord[];
  preset: EventsNavigationPreset | null;
  onRefresh: () => Promise<void>;
}) {
  const [userFilter, setUserFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [onlyUnpriced, setOnlyUnpriced] = useState(false);

  const [editingEvent, setEditingEvent] = useState<AdminEventItem | null>(null);
  const [editStatus, setEditStatus] = useState("");
  const [editCredits, setEditCredits] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editError, setEditError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const { error, run } = useActionError();
  const toast = useToast();

  // Apply smooth incoming redirection presets (e.g. from Overview KPIs or Member Breakdown)
  useEffect(() => {
    if (!preset) return;
    if (preset.userId !== undefined) setUserFilter(preset.userId);
    if (preset.onlyUnpriced !== undefined) setOnlyUnpriced(preset.onlyUnpriced);
    if (preset.status !== undefined) setStatusFilter(preset.status);
    setDateFilter("");
  }, [preset]);

  useEffect(() => {
    if (!editingEvent) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditingEvent(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingEvent]);

  const todayIst = useMemo(() => getDateKeyInIndia(new Date()), []);

  const selectedRecord = useMemo(
    () => (userFilter ? trackRecords.find((r) => r.user_id === userFilter) ?? null : null),
    [trackRecords, userFilter],
  );

  const sortedTeamRecords = useMemo(
    () =>
      [...trackRecords].sort(
        (a, b) =>
          Number(b.total_credits_used) - Number(a.total_credits_used) ||
          b.total_generations - a.total_generations,
      ),
    [trackRecords],
  );

  const allDailyRows = useMemo(() => {
    const rows: {
      date: string;
      userId: string;
      displayName: string;
      videosGenerated: number;
      completedCount: number;
      failedCount: number;
      creditsUsed: number;
      dailyBudget: number | null;
    }[] = [];
    for (const rec of trackRecords) {
      const budget = rec.daily_credit_budget !== null ? Number(rec.daily_credit_budget) : null;
      for (const day of rec.daily) {
        rows.push({
          date: day.date,
          userId: rec.user_id,
          displayName: rec.display_name,
          videosGenerated: day.videos_generated,
          completedCount: day.completed_count,
          failedCount: day.failed_count,
          creditsUsed: Number(day.credits_used),
          dailyBudget: budget,
        });
      }
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.creditsUsed - a.creditsUsed);
  }, [trackRecords]);

  const filtered = useMemo(
    () =>
      events.filter((ev) => {
        if (userFilter && ev.user_id !== userFilter) return false;
        if (statusFilter === "in_progress") {
          if (ev.status !== "initiated" && ev.status !== "pending") return false;
        } else if (statusFilter && ev.status !== statusFilter) {
          return false;
        }
        if (dateFilter && getDateKeyInIndia(ev.detected_at) !== dateFilter) return false;
        if (onlyUnpriced && !(ev.estimate?.needs_rate_review ?? true)) return false;
        return true;
      }),
    [events, userFilter, statusFilter, dateFilter, onlyUnpriced],
  );

  async function handleExportCsv() {
    await run(async () => {
      const token = getToken();
      const resp = await fetch(api.exportCsvUrl(userFilter || undefined), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`CSV export failed (HTTP ${resp.status})`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = selectedRecord
        ? `flow_credit_report_${selectedRecord.display_name.replace(/\s+/g, "_").toLowerCase()}.csv`
        : "flow_credit_report.csv";
      a.click();
      URL.revokeObjectURL(url);
      toast.success(
        selectedRecord ? `Exported CSV for ${selectedRecord.display_name}` : "Exported team CSV report",
      );
    });
  }

  function openEditModal(ev: AdminEventItem) {
    setEditError("");
    setEditingEvent(ev);
    setEditStatus(ev.status);
    setEditCredits(
      ev.estimate?.net_estimate !== null && ev.estimate?.net_estimate !== undefined
        ? String(Number(ev.estimate.net_estimate))
        : "",
    );
    setEditReason("");
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingEvent) return;
    const trimmedReason = editReason.trim();
    if (trimmedReason.length < 3) return;
    setEditError("");

    const payload: { status?: string; manual_net_estimate?: string; reason: string } = {
      reason: trimmedReason,
    };
    if (editStatus !== editingEvent.status) {
      payload.status = editStatus;
    }
    const existingNet =
      editingEvent.estimate?.net_estimate !== null && editingEvent.estimate?.net_estimate !== undefined
        ? String(Number(editingEvent.estimate.net_estimate))
        : "";
    if (editCredits.trim() !== "" && editCredits.trim() !== existingNet) {
      const parsed = Number(editCredits.trim());
      if (!Number.isFinite(parsed) || parsed < 0) {
        setEditError("Credits must be a number that is 0 or higher.");
        return;
      }
      payload.manual_net_estimate = editCredits.trim();
    }

    setSavingEdit(true);
    try {
      await api.correctEvent(editingEvent.id, payload);
      setEditingEvent(null);
      await onRefresh();
      toast.success("Generation event updated & logged");
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to save changes");
    } finally {
      setSavingEdit(false);
    }
  }

  const todayCredits = selectedRecord
    ? Number(selectedRecord.daily.find((d) => d.date === todayIst)?.credits_used ?? 0)
    : 0;
  const selectedBudget =
    selectedRecord && selectedRecord.daily_credit_budget !== null
      ? Number(selectedRecord.daily_credit_budget)
      : null;
  const todayBudgetPct =
    selectedBudget && selectedBudget > 0 ? Math.min(100, (todayCredits / selectedBudget) * 100) : 0;

  return (
    <div className="section-stack">
      {error && <div className="alert err">{error}</div>}

      {/* Top Filter Bar */}
      <section className="card" aria-label="Ledger Filters" style={{ padding: "14px 20px" }}>
        <div className="header-bar">
          <div className="form-row">
            <label className="form-row" style={{ gap: 6 }}>
              <span className="kpi-label">Member</span>
              <select
                value={userFilter}
                onChange={(e) => {
                  setUserFilter(e.target.value);
                  setDateFilter("");
                }}
              >
                <option value="">All Team Members</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.display_name}
                  </option>
                ))}
              </select>
            </label>

            <label className="form-row" style={{ gap: 6 }}>
              <span className="kpi-label">Status</span>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All Statuses</option>
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
                <option value="in_progress">In Progress</option>
                <option value="cancelled">Cancelled</option>
                <option value="unknown">Unknown</option>
              </select>
            </label>

            <label className="check" style={{ fontSize: 13 }}>
              <input
                type="checkbox"
                checked={onlyUnpriced}
                onChange={(e) => setOnlyUnpriced(e.target.checked)}
              />
              <span>Needs Rate Review Only</span>
            </label>

            {dateFilter && (
              <span className="badge crimson mono">
                Date: {dateFilter}
                <button
                  type="button"
                  aria-label="Remove date filter"
                  onClick={() => setDateFilter("")}
                  style={{
                    background: "none",
                    border: "none",
                    color: "inherit",
                    cursor: "pointer",
                    padding: 0,
                    display: "inline-flex",
                  }}
                >
                  <X size={13} />
                </button>
              </span>
            )}
          </div>

          <button type="button" className="btn primary" onClick={() => void handleExportCsv()}>
            <Download size={15} />
            <span>Export CSV</span>
          </button>
        </div>
      </section>

      {/* Individual User Track Record vs All Members Overview */}
      {selectedRecord ? (
        <section key={selectedRecord.user_id} className="section-stack view-enter" style={{ gap: 16 }}>
          <div className="header-bar">
            <div>
              <h2 className="card-title" style={{ fontSize: 17 }}>
                {selectedRecord.display_name} — Track Record{" "}
                {!selectedRecord.active && <span className="badge err">Inactive</span>}
              </h2>
              <div className="kpi-sub">
                Individual video volume, daily credits used (IST), and failed generations
              </div>
            </div>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setUserFilter("");
                setDateFilter("");
              }}
            >
              <Users size={14} /> View All Members
            </button>
          </div>

          <div className="grid-4">
            <article className="card kpi-card">
              <div className="kpi-label">Videos Generated</div>
              <div className="kpi-value">
                <AnimatedNumber value={selectedRecord.videos_generated} />
              </div>
              <div className="kpi-sub">
                {selectedRecord.completed_count} completed · {selectedRecord.total_generations} total generations
              </div>
            </article>

            <article className="card kpi-card crimson">
              <div className="kpi-label">Total Credits Used</div>
              <div className="kpi-value">
                <AnimatedNumber
                  value={Number(selectedRecord.total_credits_used)}
                  format={(n) => formatCreditValue(Math.round(n * 100) / 100)}
                />
              </div>
              <div className="kpi-sub">
                Avg {formatCreditValue(Number(selectedRecord.avg_credits_per_day))} / active day across{" "}
                {selectedRecord.active_days} {selectedRecord.active_days === 1 ? "day" : "days"}
              </div>
            </article>

            <article className="card kpi-card">
              <div className="kpi-label">Credits Used Today (IST)</div>
              <div className="kpi-value">
                <AnimatedNumber
                  value={todayCredits}
                  format={(n) => formatCreditValue(Math.round(n * 100) / 100)}
                />
              </div>
              {selectedBudget !== null ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${todayCredits > selectedBudget ? "over" : ""}`}
                      style={{ width: `${todayBudgetPct}%` }}
                    />
                  </div>
                  <div className="kpi-sub">
                    Daily budget: {formatCreditValue(selectedBudget)}{" "}
                    {todayCredits > selectedBudget && <span className="badge err">Over budget</span>}
                  </div>
                </div>
              ) : (
                <div className="kpi-sub mono" style={{ fontSize: 11.5 }}>
                  IST date: {todayIst}
                </div>
              )}
            </article>

            <article
              className={`card kpi-card ${selectedRecord.failed_count > 0 ? "danger-border" : ""}`}
            >
              <div className="kpi-head">
                <span className="kpi-label">Failed Generations</span>
                <AlertCircle
                  size={17}
                  color={selectedRecord.failed_count > 0 ? "#ef4444" : "#7b7b83"}
                />
              </div>
              <div className={`kpi-value ${selectedRecord.failed_count > 0 ? "err-text" : ""}`}>
                <AnimatedNumber value={selectedRecord.failed_count} />
              </div>
              <div className="kpi-sub">
                {selectedRecord.total_generations > 0
                  ? `${((selectedRecord.failed_count / selectedRecord.total_generations) * 100).toFixed(1)}% failure rate`
                  : "No generations recorded yet"}
              </div>
            </article>
          </div>

          <article className="card flush">
            <header className="card-header">
              <h3 className="card-title">Daily Track Record — {selectedRecord.display_name} (IST)</h3>
              <span className="badge tabular">{selectedRecord.daily.length} day(s)</span>
            </header>
            {selectedRecord.daily.length === 0 ? (
              <div className="card-body">
                <p className="kpi-sub" style={{ margin: 0 }}>
                  No generations recorded for this member yet.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date (IST)</th>
                      <th className="num">Videos Generated</th>
                      <th className="num">Completed</th>
                      <th>Failed</th>
                      <th>Credits Used</th>
                      <th className="num">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedRecord.daily.map((day) => {
                      const credits = Number(day.credits_used);
                      const overBudget = selectedBudget !== null && credits > selectedBudget;
                      const isSelectedDate = dateFilter === day.date;
                      return (
                        <tr key={day.date} className={isSelectedDate ? "row-highlight" : undefined}>
                          <td className="mono">{day.date}</td>
                          <td className="num mono" style={{ fontWeight: 600 }}>
                            {day.videos_generated}
                          </td>
                          <td className="num mono">{day.completed_count}</td>
                          <td>
                            {day.failed_count > 0 ? (
                              <span className="badge err">
                                <AlertCircle size={12} /> {day.failed_count} failed
                              </span>
                            ) : (
                              <span className="mono" style={{ color: "var(--text-muted)" }}>
                                0
                              </span>
                            )}
                          </td>
                          <td>
                            <div className="form-row" style={{ gap: 8 }}>
                              <span className="mono">
                                <strong>{formatCreditValue(credits)}</strong>
                                {selectedBudget !== null && (
                                  <span style={{ color: "var(--text-muted)" }}>
                                    {" "}
                                    / {formatCreditValue(selectedBudget)}
                                  </span>
                                )}
                              </span>
                              {overBudget && <span className="badge err">Over budget</span>}
                            </div>
                          </td>
                          <td className="num">
                            <button
                              type="button"
                              className={`btn sm ${isSelectedDate ? "crimson-soft" : ""}`}
                              onClick={() => setDateFilter(isSelectedDate ? "" : day.date)}
                            >
                              {isSelectedDate ? "Showing Day" : "Show Events"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </section>
      ) : (
        <section className="grid-2 view-enter">
          <article className="card flush">
            <header className="card-header">
              <div>
                <h2 className="card-title">Individual User Track Record</h2>
                <div className="kpi-sub">Videos generated, failures, and credits per member</div>
              </div>
            </header>
            {sortedTeamRecords.length === 0 ? (
              <div className="card-body">
                <p className="kpi-sub" style={{ margin: 0 }}>
                  No users found.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th className="num">Videos</th>
                      <th>Failed</th>
                      <th className="num">Credits</th>
                      <th className="num">Avg / Day</th>
                      <th className="num">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedTeamRecords.map((rec) => (
                      <tr
                        key={rec.user_id}
                        className="clickable-row"
                        onClick={() => {
                          setUserFilter(rec.user_id);
                          setDateFilter("");
                        }}
                      >
                        <td>
                          <div style={{ fontWeight: 500 }}>
                            {rec.display_name} {!rec.active && <span className="badge err">Inactive</span>}
                          </div>
                          <div className="kpi-sub">
                            {rec.completed_count}/{rec.total_generations} completed
                          </div>
                        </td>
                        <td className="num mono" style={{ fontWeight: 600 }}>
                          {rec.videos_generated}
                        </td>
                        <td>
                          {rec.failed_count > 0 ? (
                            <span className="badge err">
                              <AlertCircle size={12} /> {rec.failed_count}
                            </span>
                          ) : (
                            <span className="mono" style={{ color: "var(--text-muted)" }}>
                              0
                            </span>
                          )}
                        </td>
                        <td className="num mono" style={{ fontWeight: 600 }}>
                          {formatCreditValue(Number(rec.total_credits_used))}
                        </td>
                        <td className="num mono">
                          {formatCreditValue(Number(rec.avg_credits_per_day))}
                          <div className="kpi-sub">
                            {rec.active_days} {rec.active_days === 1 ? "day" : "days"}
                          </div>
                        </td>
                        <td className="num">
                          <button
                            type="button"
                            className="btn sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setUserFilter(rec.user_id);
                              setDateFilter("");
                            }}
                          >
                            View Daily
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>

          <article className="card flush">
            <header className="card-header">
              <div>
                <h2 className="card-title">Daily Credits by User (IST)</h2>
                <div className="kpi-sub">Per-user per-day video count, failures, and credits</div>
              </div>
            </header>
            {allDailyRows.length === 0 ? (
              <div className="card-body">
                <p className="kpi-sub" style={{ margin: 0 }}>
                  No daily records yet.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date (IST)</th>
                      <th>Member</th>
                      <th className="num">Videos</th>
                      <th>Failed</th>
                      <th className="num">Credits</th>
                      <th className="num">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allDailyRows.slice(0, 30).map((row) => (
                      <tr key={`${row.date}-${row.userId}`}>
                        <td className="mono">{row.date}</td>
                        <td style={{ fontWeight: 500 }}>{row.displayName}</td>
                        <td className="num mono">{row.videosGenerated}</td>
                        <td>
                          {row.failedCount > 0 ? (
                            <span className="badge err">{row.failedCount}</span>
                          ) : (
                            <span className="mono" style={{ color: "var(--text-muted)" }}>
                              0
                            </span>
                          )}
                        </td>
                        <td className="num mono" style={{ fontWeight: 600 }}>
                          {formatCreditValue(row.creditsUsed)}
                          {row.dailyBudget !== null && row.creditsUsed > row.dailyBudget && (
                            <>
                              {" "}
                              <span className="badge err">Over</span>
                            </>
                          )}
                        </td>
                        <td className="num">
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => {
                              setUserFilter(row.userId);
                              setDateFilter(row.date);
                            }}
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </section>
      )}

      {/* Generation Events Table */}
      <ScrollReveal delay={70}>
      <section className="card flush" aria-label="Generation Events Ledger">
        <header className="card-header">
          <div className="form-row" style={{ gap: 8 }}>
            <h2 className="card-title">
              Generation Events ({filtered.length})
              {dateFilter ? ` — ${dateFilter}` : ""}
            </h2>
          </div>
          {(userFilter || statusFilter || dateFilter || onlyUnpriced) && (
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setUserFilter("");
                setStatusFilter("");
                setDateFilter("");
                setOnlyUnpriced(false);
              }}
            >
              Clear Filters
            </button>
          )}
        </header>

        {filtered.length === 0 ? (
          <div className="card-body">
            <p className="kpi-sub" style={{ margin: 0 }}>
              No generation events match the current filters.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time (IST)</th>
                  <th>User / Device</th>
                  <th>Model / Mode</th>
                  <th>Project Tag</th>
                  <th>Status</th>
                  <th>Credits Used</th>
                  <th>Flags</th>
                  <th className="num">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((ev) => {
                  const info = describeGenerationCredits(ev);
                  const isEditing = editingEvent?.id === ev.id;
                  return (
                    <tr key={ev.id} className={isEditing ? "row-highlight" : undefined}>
                      <td className="tabular" style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                        {formatDateTimeInIndia(ev.detected_at)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{ev.user_display_name}</div>
                        <div className="kpi-sub">{ev.device_name}</div>
                      </td>
                      <td style={{ color: "var(--text-secondary)" }}>
                        {ev.model || ev.event_type}
                        {ev.mode && <div className="kpi-sub">{ev.mode}</div>}
                      </td>
                      <td className="mono" style={{ color: "var(--text-secondary)", fontSize: 12 }}>
                        {ev.project_tag || "—"}
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            ev.status === "completed" ? "ok" : ev.status === "failed" ? "err" : "warn"
                          }`}
                        >
                          {ev.status}
                        </span>
                      </td>
                      <td title={info.tooltip}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                          <strong className="mono" style={{ fontSize: 14 }}>
                            {info.credits === null ? "Pending" : formatCreditValue(info.credits)}
                          </strong>
                          <span className={`badge ${info.badgeClass}`}>{info.sourceLabel}</span>
                        </div>
                        {info.breakdown && (
                          <div className="kpi-sub mono" style={{ fontSize: 11.5 }}>
                            {info.breakdown}
                          </div>
                        )}
                        {info.balanceMovement && (
                          <div className="kpi-sub mono" style={{ fontSize: 11.5 }}>
                            Balance {info.balanceMovement}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="form-row" style={{ gap: 4 }}>
                          {ev.estimate?.needs_rate_review && <span className="badge warn">Needs Rate</span>}
                          {ev.concurrent_window && <span className="badge">Concurrent</span>}
                          {ev.source === "simulated" && <span className="badge">Simulated</span>}
                          {!ev.estimate?.needs_rate_review && !ev.concurrent_window && ev.source !== "simulated" && (
                            <span style={{ color: "var(--text-muted)" }}>—</span>
                          )}
                        </div>
                      </td>
                      <td className="num">
                        <button
                          type="button"
                          className={`btn sm ${isEditing ? "primary" : ""}`}
                          onClick={() => openEditModal(ev)}
                        >
                          {isEditing ? "Editing" : "Edit"}
                        </button>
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

      {/* Edit Generation Event Modal */}
      {editingEvent && (
        <div className="modal-backdrop" onClick={() => setEditingEvent(null)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Edit generation event"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h3 className="card-title">Edit Generation Event</h3>
                <div className="kpi-sub mono" style={{ marginTop: 2 }}>
                  {editingEvent.id.slice(0, 8)} · {editingEvent.user_display_name}
                </div>
              </div>
              <button
                type="button"
                className="btn sm ghost"
                aria-label="Close modal"
                onClick={() => setEditingEvent(null)}
              >
                <X size={16} />
              </button>
            </div>

            <form className="auth-form" onSubmit={handleSaveEdit}>
              <label className="field">
                <span>Status</span>
                <select value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
                  {EVENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Net Credits (leave unchanged to keep estimate)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="mono"
                  value={editCredits}
                  onChange={(e) => setEditCredits(e.target.value)}
                  placeholder="e.g. 0 if refunded"
                />
              </label>

              <label className="field">
                <span>Required Reason (logged to audit history)</span>
                <input
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g. Generation failed in Flow UI"
                  minLength={3}
                  required
                  autoFocus
                />
              </label>

              {editError && (
                <div className="alert err" role="alert">
                  {editError}
                </div>
              )}

              <div className="form-row" style={{ justifyContent: "flex-end", marginTop: 4 }}>
                <button type="button" className="btn" onClick={() => setEditingEvent(null)}>
                  Cancel
                </button>
                <button
                  className="btn primary"
                  type="submit"
                  disabled={savingEdit || editReason.trim().length < 3}
                >
                  {savingEdit ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
