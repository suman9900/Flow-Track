import { useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Info,
  Shield,
  Wallet,
} from "lucide-react";
import type {
  AdminEventItem,
  DashboardSummaryResponse,
  LearnedPriceItem,
  PriceChartItem,
} from "../api/client";
import type { EventsNavigationPreset, TabId } from "../App";
import { formatDateTimeInIndia, parseServerDate } from "../utils/date";
import { describeGenerationCredits, formatCreditValue } from "../utils/credits";
import { AnimatedNumber, ScrollReveal } from "../utils/motion";
import { LearnedPricesCard } from "./LearnedPricesCard";
import { PriceChartsCard } from "./PriceChartsCard";

const RECENT_GENERATIONS_LIMIT = 8;

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "#09090d",
  border: "1px solid #24252e",
  borderRadius: "8px",
  color: "#f8fafc",
  fontSize: "12px",
};

export function OverviewTab({
  summary,
  events,
  learnedPrices,
  priceCharts,
  onRefresh,
  onNavigate,
}: {
  summary: DashboardSummaryResponse;
  events: AdminEventItem[];
  learnedPrices: LearnedPriceItem[];
  priceCharts: PriceChartItem[];
  onRefresh: () => Promise<void>;
  onNavigate: (tab: TabId, preset?: Omit<EventsNavigationPreset, "nonce">) => void;
}) {
  const [showBoundary, setShowBoundary] = useState(true);

  const recentGenerations = [...events]
    .sort((a, b) => parseServerDate(b.detected_at).getTime() - parseServerDate(a.detected_at).getTime())
    .slice(0, RECENT_GENERATIONS_LIMIT);

  const userChartData = summary.users.map((u) => ({
    name: u.display_name,
    credits: Number(u.estimated_credits),
    events: u.event_count,
  }));

  const dailyData = summary.daily_series.map((d) => ({
    date: d.date,
    credits: Number(d.estimated_credits),
    events: d.event_count,
  }));

  return (
    <div className="section-stack">
      {/* 1. Collapsible Accounting Boundary Strip */}
      <section className="info-strip" aria-label="Accounting Boundary">
        <div className="info-strip-main">
          <Info size={16} color="#f43f5e" style={{ flexShrink: 0 }} />
          {showBoundary ? (
            <span>
              <strong style={{ color: "#f8fafc" }}>Accounting Boundary:</strong> Individual credits are calculated from
              official credit charts and observed shared-account balance drops. Shared Google Account balance comes from
              official or observed snapshots.
            </span>
          ) : (
            <span>
              <strong style={{ color: "#f8fafc" }}>Accounting Boundary</strong> — Click to view note
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn sm ghost"
          aria-expanded={showBoundary}
          aria-label={showBoundary ? "Collapse accounting boundary" : "Expand accounting boundary"}
          onClick={() => setShowBoundary((s) => !s)}
        >
          <ChevronDown size={15} className={`chevron ${showBoundary ? "open" : ""}`} />
        </button>
      </section>

      {/* 2. 4-Column Interactive KPI Row */}
      <section className="grid-4" aria-label="Key Performance Indicators">
        <article
          className="card kpi-card crimson interactive"
          onClick={() => onNavigate("reconciliation")}
          title="Open Reconciliation snapshots"
        >
          <div className="kpi-head">
            <span className="kpi-label">Shared Account Latest Balance</span>
            <Wallet size={17} color="#f43f5e" />
          </div>
          <div className="kpi-value">
            {summary.latest_balance_snapshot ? (
              <AnimatedNumber
                value={Number(summary.latest_balance_snapshot.balance)}
                format={(n) => Math.round(n).toLocaleString()}
              />
            ) : (
              "No snapshot"
            )}
          </div>
          <div className="kpi-sub mono" style={{ fontSize: 11.5 }}>
            {summary.latest_balance_snapshot
              ? `${summary.latest_balance_snapshot.source} · ${formatDateTimeInIndia(summary.latest_balance_snapshot.observed_at)}`
              : "Record a snapshot in Reconciliation"}
          </div>
        </article>

        <article
          className="card kpi-card interactive"
          onClick={() => onNavigate("events")}
          title="Open Events Ledger"
        >
          <div className="kpi-head">
            <span className="kpi-label">Team Estimated Credits</span>
            <span className="badge crimson">Chart</span>
          </div>
          <div className="kpi-value">
            <AnimatedNumber
              value={Number(summary.team_estimated_credits)}
              format={(n) => formatCreditValue(Math.round(n * 100) / 100)}
            />
          </div>
          <div className="kpi-sub">{summary.total_events} observed generations</div>
        </article>

        <article
          className={`card kpi-card interactive ${summary.unpriced_events_count > 0 ? "danger-border" : ""}`}
          onClick={() => onNavigate("events", { onlyUnpriced: true })}
          title="Filter Events Ledger by unpriced generations"
        >
          <div className="kpi-head">
            <span className="kpi-label">Needs Rate Review</span>
            {summary.unpriced_events_count > 0 ? (
              <AlertTriangle size={17} color="#f59e0b" />
            ) : (
              <CheckCircle2 size={17} color="#10b981" />
            )}
          </div>
          <div className={`kpi-value ${summary.unpriced_events_count > 0 ? "warn-text" : ""}`}>
            <AnimatedNumber value={summary.unpriced_events_count} />
          </div>
          <div className="kpi-sub">
            {summary.unpriced_events_count > 0
              ? "Events needing rate review"
              : "All generations matched to chart or rate"}
          </div>
        </article>

        <article
          className="card kpi-card interactive"
          onClick={() => onNavigate("events", { status: "failed" })}
          title="Inspect failed generations"
        >
          <div className="kpi-head">
            <span className="kpi-label">Pending Refunds / Warnings</span>
            <Shield size={17} color="#7b7b83" />
          </div>
          <div className="kpi-value">
            <AnimatedNumber value={summary.pending_refunds_count} /> /{" "}
            <AnimatedNumber value={summary.low_confidence_count} />
          </div>
          <div className="kpi-sub">Pending refunds · Low-confidence</div>
        </article>
      </section>

      {/* 3. Recent Generations — Credits Used */}
      <ScrollReveal delay={60}>
      <section className="card flush" aria-label="Recent Generations">
        <header className="card-header">
          <div className="form-row" style={{ gap: 8 }}>
            <h2 className="card-title">Recent Generations — Credits Used</h2>
            <span className="badge tabular">{recentGenerations.length} latest</span>
          </div>
          <button type="button" className="link-btn" onClick={() => onNavigate("events")}>
            <span>View Full Ledger</span>
            <ArrowRight size={15} />
          </button>
        </header>

        {recentGenerations.length === 0 ? (
          <div className="card-body">
            <p className="kpi-sub" style={{ margin: 0 }}>
              No generations recorded yet.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time (IST)</th>
                  <th>Member / Device</th>
                  <th>Model / Settings</th>
                  <th>Status</th>
                  <th>Credits Used</th>
                  <th className="num">Balance Before → After</th>
                </tr>
              </thead>
              <tbody>
                {recentGenerations.map((ev) => {
                  const info = describeGenerationCredits(ev);
                  return (
                    <tr
                      key={ev.id}
                      className="clickable-row"
                      onClick={() => onNavigate("events", { userId: ev.user_id })}
                      title={`View ${ev.user_display_name}'s track record`}
                    >
                      <td className="tabular" style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                        {formatDateTimeInIndia(ev.detected_at)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{ev.user_display_name}</div>
                        <div className="kpi-sub">{ev.device_name}</div>
                      </td>
                      <td style={{ color: "var(--text-secondary)" }}>{ev.model || ev.event_type}</td>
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
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <strong className="tabular" style={{ fontSize: 15 }}>
                            {info.credits === null ? "Pending" : formatCreditValue(info.credits)}
                          </strong>
                          <span className={`badge ${info.badgeClass}`}>{info.sourceLabel}</span>
                        </div>
                        {info.breakdown && (
                          <div className="kpi-sub mono" style={{ fontSize: 11.5, marginTop: 2 }}>
                            {info.breakdown}
                          </div>
                        )}
                      </td>
                      <td className="num mono" style={{ color: info.balanceMovement ? "var(--on-surface)" : "var(--text-muted)" }}>
                        {info.balanceMovement ?? "—"}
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

      {/* 4. 2-Column Analytics Row */}
      <ScrollReveal delay={80}>
      <section className="grid-2" aria-label="Credit Analytics">
        <article className="card">
          <div className="header-bar" style={{ marginBottom: 14 }}>
            <h2 className="card-title">Credits by Team Member</h2>
            <span className="kpi-sub tabular">
              Total: {formatCreditValue(Number(summary.team_estimated_credits))} credits
            </span>
          </div>
          <div style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={userChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a1b23" vertical={false} />
                <XAxis dataKey="name" stroke="#7b7b83" tick={{ fill: "#a1a1aa", fontSize: 12 }} axisLine={{ stroke: "#24252e" }} tickLine={false} />
                <YAxis stroke="#7b7b83" tick={{ fill: "#7b7b83", fontSize: 11, fontFamily: "JetBrains Mono" }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={{ fill: "rgba(225, 29, 72, 0.08)" }} />
                <Bar dataKey="credits" name="Credits" fill="#e11d48" radius={[6, 6, 0, 0]} maxBarSize={54} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="card">
          <div className="header-bar" style={{ marginBottom: 14 }}>
            <h2 className="card-title">Daily Credit Trend</h2>
            <span className="kpi-sub tabular">{dailyData.length} active day(s)</span>
          </div>
          <div style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer>
              <AreaChart data={dailyData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="crimsonAreaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f43f5e" stopOpacity={0.32} />
                    <stop offset="100%" stopColor="#f43f5e" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a1b23" vertical={false} />
                <XAxis dataKey="date" stroke="#7b7b83" tick={{ fill: "#a1a1aa", fontSize: 11, fontFamily: "JetBrains Mono" }} axisLine={{ stroke: "#24252e" }} tickLine={false} />
                <YAxis stroke="#7b7b83" tick={{ fill: "#7b7b83", fontSize: 11, fontFamily: "JetBrains Mono" }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Area
                  type="monotone"
                  dataKey="credits"
                  name="Credits"
                  stroke="#f43f5e"
                  strokeWidth={2.5}
                  fill="url(#crimsonAreaFill)"
                  dot={{ r: 4, fill: "#0d0e12", stroke: "#f43f5e", strokeWidth: 2 }}
                  activeDot={{ r: 5, fill: "#e11d48", stroke: "#f8fafc", strokeWidth: 1.5 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </article>
      </section>
      </ScrollReveal>

      {/* 5. Official Credit Charts Accordion */}
      <ScrollReveal delay={60}>
        <PriceChartsCard charts={priceCharts} />
      </ScrollReveal>

      {/* 6. Bottom 2-Column Row: Member Breakdown & Learned Prices / Project Tags */}
      <ScrollReveal delay={80}>
      <section className="grid-2" aria-label="Member Breakdown and Learned Prices">
        <article className="card flush">
          <header className="card-header">
            <h2 className="card-title">Member Breakdown</h2>
            <span className="kpi-sub">Click a member for daily track record</span>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th className="num">Events</th>
                  <th className="num">Completed</th>
                  <th className="num">Credits Used</th>
                  <th className="num">Daily Soft Budget</th>
                </tr>
              </thead>
              <tbody>
                {summary.users.map((u) => (
                  <tr
                    key={u.user_id}
                    className="clickable-row"
                    onClick={() => onNavigate("events", { userId: u.user_id })}
                  >
                    <td>
                      <span style={{ fontWeight: 500 }}>{u.display_name}</span>{" "}
                      {!u.active && <span className="badge err">Inactive</span>}
                    </td>
                    <td className="num mono">{u.event_count}</td>
                    <td className="num mono">{u.completed_count}</td>
                    <td className="num mono" style={{ fontWeight: 600 }}>
                      {formatCreditValue(Number(u.estimated_credits))}
                    </td>
                    <td className="num mono" style={{ color: "var(--text-muted)" }}>
                      {u.daily_credit_budget ? `${formatCreditValue(Number(u.daily_credit_budget))} / day` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <div className="section-stack" style={{ gap: 16 }}>
          <LearnedPricesCard prices={learnedPrices} onRefresh={onRefresh} />

          <article className="card flush">
            <header className="card-header">
              <h2 className="card-title">Usage by Project / Client Tag</h2>
              <span className="badge tabular">{summary.project_tags.length} tags</span>
            </header>
            {summary.project_tags.length === 0 ? (
              <div className="card-body">
                <p className="kpi-sub" style={{ margin: 0 }}>
                  No tagged events yet. Set a project tag in the Chrome extension popup.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Project Tag</th>
                      <th className="num">Events</th>
                      <th className="num">Credits Used</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.project_tags.map((t) => (
                      <tr key={t.project_tag}>
                        <td>
                          <span className="badge mono">{t.project_tag}</span>
                        </td>
                        <td className="num mono">{t.event_count}</td>
                        <td className="num mono" style={{ fontWeight: 600 }}>
                          {formatCreditValue(Number(t.estimated_credits))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </div>
      </section>
      </ScrollReveal>
    </div>
  );
}
