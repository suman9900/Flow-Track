import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { PriceChartItem } from "../api/client";
import { Collapsible } from "../utils/motion";

export function PriceChartsCard({ charts }: { charts: PriceChartItem[] }) {
  const [expanded, setExpanded] = useState(true);

  if (charts.length === 0) {
    return (
      <section className="card">
        <h2 className="card-title">Official Credit Charts</h2>
        <p className="kpi-sub" style={{ marginTop: 6 }}>
          No credit charts configured.
        </p>
      </section>
    );
  }

  return (
    <section className="card flush" aria-label="Official Credit Charts">
      {charts.map((chart) => {
        const tierBreak =
          chart.tiers_json.length > 1 ? Number(chart.tiers_json[0].up_to_seconds) + 1 : null;
        return (
          <div key={chart.id}>
            <button
              type="button"
              className="accordion-trigger card-header"
              style={{ borderBottom: expanded ? "1px solid var(--border-card)" : "none" }}
              onClick={() => setExpanded((e) => !e)}
              aria-expanded={expanded}
            >
              <div className="form-row" style={{ gap: 8 }}>
                <h2 className="card-title">Official Credit Charts</h2>
                <span style={{ color: "var(--text-muted)" }}>·</span>
                <span style={{ fontWeight: 500 }}>
                  {chart.model_name} — {chart.resolution}
                </span>
                {chart.is_default && <span className="badge ok">Default</span>}
                {!chart.active && <span className="badge err">Inactive</span>}
              </div>
              <div className="form-row" style={{ gap: 10 }}>
                {chart.notes && <span className="kpi-sub">{chart.notes}</span>}
                <ChevronDown size={17} className={`chevron ${expanded ? "open" : ""}`} color="#7b7b83" />
              </div>
            </button>

            <Collapsible open={expanded}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Video Duration</th>
                      <th>Credit Calculation</th>
                      <th className="num">Total Credits</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chart.preview.map((row) => {
                      const sec = Number(row.seconds);
                      const isTierShift = tierBreak !== null && sec === tierBreak;
                      const isMax = sec === Number(chart.max_seconds);
                      return (
                        <tr key={row.seconds} className={isTierShift ? "row-highlight" : undefined}>
                          <td className="mono">
                            {row.seconds}s{isMax ? " (max)" : ""}{" "}
                            {isTierShift && (
                              <span className="badge crimson" style={{ marginLeft: 6 }}>
                                Tier Shift
                              </span>
                            )}
                          </td>
                          <td className="mono" style={{ color: isTierShift ? "var(--on-surface)" : "var(--text-secondary)" }}>
                            {row.calculation}
                          </td>
                          <td
                            className="num mono"
                            style={{
                              fontWeight: 600,
                              color: isTierShift ? "var(--primary-hover)" : "var(--on-surface)",
                            }}
                          >
                            {row.total}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Collapsible>
          </div>
        );
      })}
    </section>
  );
}
