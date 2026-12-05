import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DashboardSummaryResponse } from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";

export function OverviewTab({ summary }: { summary: DashboardSummaryResponse }) {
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
    <div>
      <div className="notice">
        <strong>Accounting Boundary:</strong> Individual totals below are{" "}
        <strong>estimated credits</strong> derived from observed device activity and configured
        rates. Shared Google Account balance comes from official/observed snapshots and does not
        represent per-person Google billing.
      </div>

      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Shared Account Latest Balance</div>
          <div className="kpi-value">
            {summary.latest_balance_snapshot
              ? Number(summary.latest_balance_snapshot.balance).toLocaleString()
              : "No snapshot"}
          </div>
          <div className="kpi-sub">
            {summary.latest_balance_snapshot
              ? `${summary.latest_balance_snapshot.source} • ${formatDateTimeInIndia(summary.latest_balance_snapshot.observed_at)}`
              : "Record a balance snapshot in Reconciliation"}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Team Estimated Credits</div>
          <div className="kpi-value">{Number(summary.team_estimated_credits).toFixed(2)}</div>
          <div className="kpi-sub">{summary.total_events} observed events</div>
        </div>

        <div className="card">
          <div className="kpi-label">Needs Rate Review</div>
          <div className="kpi-value">{summary.unpriced_events_count}</div>
          <div className="kpi-sub">Events with unpriced/unknown model rates</div>
        </div>

        <div className="card">
          <div className="kpi-label">Pending Refunds / Warnings</div>
          <div className="kpi-value">
            {summary.pending_refunds_count} / {summary.low_confidence_count}
          </div>
          <div className="kpi-sub">Pending refunds • Low-confidence/unknown</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Estimated Credits by Team Member</h3>
          <div style={{ width: "100%", height: 260 }}>
            <ResponsiveContainer>
              <BarChart data={userChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="name" stroke="#94a3b8" />
                <YAxis stroke="#94a3b8" />
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155" }} />
                <Bar dataKey="credits" fill="#3b82f6" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <h3>Daily Estimated Credit Trend</h3>
          <div style={{ width: "100%", height: 260 }}>
            <ResponsiveContainer>
              <LineChart data={dailyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="date" stroke="#94a3b8" />
                <YAxis stroke="#94a3b8" />
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155" }} />
                <Line type="monotone" dataKey="credits" stroke="#10b981" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Dynamic Member Breakdown</h3>
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Events</th>
                <th>Completed</th>
                <th>Estimated Credits</th>
                <th>Daily Soft Budget</th>
              </tr>
            </thead>
            <tbody>
              {summary.users.map((u) => (
                <tr key={u.user_id}>
                  <td>
                    {u.display_name}{" "}
                    {!u.active && <span className="badge err">Inactive</span>}
                  </td>
                  <td>{u.event_count}</td>
                  <td>{u.completed_count}</td>
                  <td>{Number(u.estimated_credits).toFixed(2)}</td>
                  <td>{u.daily_credit_budget ? Number(u.daily_credit_budget).toFixed(0) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>Usage by Project / Client Tag</h3>
          {summary.project_tags.length === 0 ? (
            <p className="kpi-sub">No tagged events yet. Users can set a project tag in the extension popup.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Project Tag</th>
                  <th>Events</th>
                  <th>Estimated Credits</th>
                </tr>
              </thead>
              <tbody>
                {summary.project_tags.map((t) => (
                  <tr key={t.project_tag}>
                    <td>{t.project_tag}</td>
                    <td>{t.event_count}</td>
                    <td>{Number(t.estimated_credits).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
