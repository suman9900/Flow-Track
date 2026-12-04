import type { AuditLogItem } from "../api/client";

export function AuditLogTab({ logs }: { logs: AuditLogItem[] }) {
  return (
    <div className="card">
      <h3>Audit History ({logs.length})</h3>
      <table>
        <thead>
          <tr>
            <th>Timestamp</th>
            <th>Action</th>
            <th>Entity</th>
            <th>Metadata</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((entry) => (
            <tr key={entry.id}>
              <td>{new Date(entry.created_at).toLocaleString()}</td>
              <td><span className="badge">{entry.action}</span></td>
              <td className="mono">{entry.entity_type} ({entry.entity_id.slice(0, 8)})</td>
              <td className="mono" style={{ fontSize: 11 }}>
                {entry.metadata_json ? JSON.stringify(entry.metadata_json) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
