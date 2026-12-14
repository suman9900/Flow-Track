import { api, type LearnedPriceItem } from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";
import { formatCreditValue } from "../utils/credits";
import { useActionError } from "../utils/useActionError";
import { useToast } from "./ToastProvider";

export function LearnedPricesCard({
  prices,
  onRefresh,
}: {
  prices: LearnedPriceItem[];
  onRefresh: () => Promise<void>;
}) {
  const { error, run } = useActionError();
  const toast = useToast();

  async function handleEdit(price: LearnedPriceItem) {
    const value = window.prompt(
      `Credits per output for "${price.display_label}":`,
      String(Number(price.credits_per_output)),
    );
    if (value === null) return;
    if (!(Number(value) > 0)) {
      window.alert("Please enter a number greater than 0.");
      return;
    }
    const reason = window.prompt("Reason for changing this price (required for audit log):");
    if (!reason || reason.trim().length < 3) return;
    const saved = await run(() =>
      api.updateLearnedPrice(price.id, { credits_per_output: value.trim(), reason: reason.trim() }),
    );
    if (saved) {
      await onRefresh();
      toast.success(`Updated price for ${price.display_label}`);
    }
  }

  return (
    <article className="card flush">
      <header className="card-header">
        <h2 className="card-title">Learned Prices by Settings</h2>
        <span className="badge">Auto-matched</span>
      </header>
      {error && (
        <div className="card-body" style={{ paddingBottom: 0 }}>
          <div className="alert err">{error}</div>
        </div>
      )}
      {prices.length === 0 ? (
        <div className="card-body">
          <p className="kpi-sub" style={{ margin: 0 }}>
            No extra learned prices yet. Generations covered by an Official Credit Chart are priced directly from the
            chart; any other resolution learns its price automatically after one solo generation.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Settings Profile</th>
                <th className="num">Credits / Output</th>
                <th>Source</th>
                <th>Last Seen</th>
                <th className="num">Action</th>
              </tr>
            </thead>
            <tbody>
              {prices.map((p) => (
                <tr key={p.id}>
                  <td className="mono" style={{ fontSize: 12.5 }}>
                    {p.display_label}
                  </td>
                  <td className="num mono" style={{ fontWeight: 600 }}>
                    {formatCreditValue(Number(p.credits_per_output))}
                  </td>
                  <td>
                    <span className={`badge ${p.source === "admin" ? "crimson" : "ok"}`}>
                      {p.source === "admin" ? "Admin set" : `Observed (${p.sample_count})`}
                    </span>
                  </td>
                  <td className="kpi-sub">{p.last_observed_at ? formatDateTimeInIndia(p.last_observed_at) : "—"}</td>
                  <td className="num">
                    <button className="btn sm" onClick={() => void handleEdit(p)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}
