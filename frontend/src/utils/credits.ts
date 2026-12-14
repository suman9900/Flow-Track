import type { AdminEventItem } from "../api/client";

export interface GenerationCreditInfo {
  /** Credits charged for this generation, or null when unknown. */
  credits: number | null;
  /** Short label describing where the number came from. */
  sourceLabel: string;
  badgeClass: "ok" | "warn" | "err" | "";
  /** Optional "225 → 210" balance movement for observed generations. */
  balanceMovement: string | null;
  /** Chart calculation, e.g. "(10 × 3) + (3 × 6)". */
  breakdown: string | null;
  tooltip: string;
}

function formatCredits(value: number): string {
  return Number.isInteger(value) ? value.toString() : value.toFixed(2);
}

export function formatCreditValue(value: number | null): string {
  return value === null ? "—" : formatCredits(value);
}

export function describeGenerationCredits(ev: AdminEventItem): GenerationCreditInfo {
  return { breakdown: null, ...describeBase(ev) };
}

function describeBase(ev: AdminEventItem): Omit<GenerationCreditInfo, "breakdown"> & { breakdown?: string | null } {
  const net = ev.estimate?.net_estimate;
  const credits = net !== null && net !== undefined ? Number(net) : null;

  const balanceMovement =
    ev.balance_before !== null && ev.balance_after !== null
      ? `${formatCredits(Number(ev.balance_before))} → ${formatCredits(Number(ev.balance_after))}`
      : null;

  if (ev.estimate?.manual_override_reason) {
    return {
      credits,
      sourceLabel: "Manual",
      badgeClass: "",
      balanceMovement,
      tooltip: `Admin override: ${ev.estimate.manual_override_reason}`,
    };
  }

  if (ev.chart_issue) {
    return {
      credits,
      sourceLabel: "Outside chart",
      badgeClass: "err",
      balanceMovement,
      tooltip: `Not priced from the credit chart: ${ev.chart_issue}. Check the detected settings or use Override.`,
    };
  }

  if ((ev.estimate?.calculation_version ?? "").endsWith("chart")) {
    const breakdown = ev.credit_breakdown;
    const observed = ev.observed_credits !== null ? Number(ev.observed_credits) : null;
    const formula = breakdown && credits !== null ? `${breakdown} = ${formatCredits(credits)}` : null;
    if (observed !== null && credits !== null && observed !== credits) {
      return {
        credits,
        sourceLabel: `Chart ≠ balance (${formatCredits(observed)})`,
        badgeClass: "warn",
        balanceMovement,
        breakdown: formula,
        tooltip: `Chart price ${formula ?? ""}, but the shared balance dropped by ${formatCredits(observed)}. Settings may have been misread or the chart may be outdated.`,
      };
    }
    return {
      credits,
      sourceLabel: observed !== null ? "Chart ✓" : "Chart",
      badgeClass: observed !== null ? "ok" : "",
      balanceMovement,
      breakdown: formula,
      tooltip:
        observed !== null
          ? `Credit chart: ${formula ?? ""}. Confirmed by the shared balance drop.`
          : `Credit chart: ${formula ?? ""}. Waiting for the balance drop to confirm.`,
    };
  }

  switch (ev.observed_credits_method) {
    case "balance_delta":
      return {
        credits,
        sourceLabel: "Observed",
        badgeClass: "ok",
        balanceMovement,
        tooltip: "Exact: shared balance drop observed right after this generation. Also teaches the price for these settings.",
      };
    case "learned_match":
      return {
        credits,
        sourceLabel: "Settings price ✓",
        badgeClass: "ok",
        balanceMovement,
        tooltip:
          "Charged the learned price for these settings (type · model · resolution · duration); the shared balance drop confirmed the total.",
      };
    case "learned_remainder":
      return {
        credits,
        sourceLabel: "Observed (remainder)",
        badgeClass: "ok",
        balanceMovement,
        tooltip: "Concurrent generations: the others were charged their learned prices and this one got the rest of the drop.",
      };
    case "needs_review":
      return {
        credits,
        sourceLabel: "Needs review",
        badgeClass: "err",
        balanceMovement: balanceMovement ? `${balanceMovement} (shared drop)` : null,
        tooltip:
          "Several generations ran at the same time and their settings prices are not known yet, so the drop could not be split. Use Override to assign credits.",
      };
    case "balance_delta_matched":
      return {
        credits,
        sourceLabel: "Observed (split)",
        badgeClass: "ok",
        balanceMovement,
        tooltip: "One balance drop covered several generations; split using each generation's expected cost.",
      };
    case "balance_delta_fifo":
      return {
        credits,
        sourceLabel: "Observed (approx.)",
        badgeClass: "warn",
        balanceMovement,
        tooltip: "Balance drop overlapped other generations; assigned to the oldest pending one. Review if needed.",
      };
  }

  if (credits === null) {
    return {
      credits: null,
      sourceLabel: "Awaiting balance",
      badgeClass: "warn",
      balanceMovement: null,
      tooltip: "No balance drop observed yet for this generation and no rate/quote is configured.",
    };
  }

  const calc = ev.estimate?.calculation_version ?? "";
  if (calc.endsWith("learned")) {
    return {
      credits,
      sourceLabel: "Settings price",
      badgeClass: "",
      balanceMovement: null,
      tooltip: "Learned price for these settings; waiting for the shared balance drop to confirm.",
    };
  }
  if (calc.endsWith("ui-quote")) {
    return {
      credits,
      sourceLabel: "Flow quote",
      badgeClass: "",
      balanceMovement: null,
      tooltip: "Credit cost shown by Flow before the generation was submitted.",
    };
  }
  return {
    credits,
    sourceLabel: "Rate",
    badgeClass: "",
    balanceMovement: null,
    tooltip: "Estimated from the configured credit rate table.",
  };
}
