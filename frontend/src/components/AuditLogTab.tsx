import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { AuditLogItem } from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";

function actionDotClass(action: string): "crimson" | "ok" | "warn" | "muted" {
  const lower = action.toLowerCase();
  if (
    lower.includes("revok") ||
    lower.includes("delete") ||
    lower.includes("lock") ||
    lower.includes("password") ||
    lower.includes("invite") ||
    lower.includes("login")
  ) {
    return "crimson";
  }
  if (lower.includes("correct") || lower.includes("update") || lower.includes("change") || lower.includes("review")) {
    return "warn";
  }
  if (lower.includes("creat") || lower.includes("pair") || lower.includes("bootstrap") || lower.includes("signed_up")) {
    return "ok";
  }
  return "muted";
}

function formatMetaValue(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") return String(val);
  return JSON.stringify(val);
}

export function AuditLogTab({ logs }: { logs: AuditLogItem[] }) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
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
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (entry) =>
        entry.action.toLowerCase().includes(q) ||
        entry.entity_type.toLowerCase().includes(q) ||
        entry.entity_id.toLowerCase().includes(q) ||
        (entry.metadata_json && JSON.stringify(entry.metadata_json).toLowerCase().includes(q)),
    );
  }, [logs, query]);

  return (
    <section className="card flush" aria-label="Audit History">
      <header className="card-header">
        <div className="form-row" style={{ gap: 8 }}>
          <h2 className="card-title">Audit History ({filtered.length})</h2>
          <span className="badge mono">{logs.length} total</span>
        </div>
        <div className="search-wrap">
          <Search size={15} />
          <input
            ref={searchRef}
            type="search"
            placeholder="Filter by action, entity, or detail… (press /)"
            aria-label="Filter by action or entity"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </header>

      {filtered.length === 0 ? (
        <div className="card-body">
          <p className="kpi-sub" style={{ margin: 0 }}>
            No audit entries match "{query}".
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp (IST)</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => {
                const entries = entry.metadata_json ? Object.entries(entry.metadata_json) : [];
                return (
                  <tr key={entry.id}>
                    <td className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                      {formatDateTimeInIndia(entry.created_at)}
                    </td>
                    <td>
                      <span className="badge mono" style={{ color: "var(--on-surface)" }}>
                        <span className={`status-dot ${actionDotClass(entry.action)}`} />
                        {entry.action}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                      {entry.entity_type} · {entry.entity_id.slice(0, 8)}
                    </td>
                    <td>
                      {entries.length === 0 ? (
                        <span style={{ color: "var(--text-muted)" }}>—</span>
                      ) : (
                        <div className="chip-list">
                          {entries.map(([k, v]) => {
                            const formatted = formatMetaValue(v);
                            return (
                              <span key={k} className="meta-chip" title={`${k}: ${formatted}`}>
                                <strong>{k}:</strong> {formatted}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
