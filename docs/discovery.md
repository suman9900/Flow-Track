# Milestone A – Discovery: Google Flow UI, Credit Model & Safe Signals

> **Scope & Compliance:** This document records publicly documented Google Flow and Google One AI credit behavior and defines safe, permitted UI observation boundaries. No private APIs, undocumented endpoints, cookies, OAuth tokens, or console-error strings are used.

## 1. Verified Official Surfaces

| Surface | URL | Role in Flow Credit Tracker |
|---|---|---|
| Google Flow Web App | `https://flow.google.com/` (also reached via redirect from `https://labs.google/fx/tools/flow`) | Target origin for Chrome Extension `content_script`. Only origin observed by the extension. |
| Google One AI Credits | `https://one.google.com/ai/credits` | Official account-level balance and credit top-up/subscription view. Source for admin manual/verified balance snapshots (`source = "official_google_one"`). |

## 2. Publicly Documented Credit & Tier Behavior

- **Shared Pool Model:** Google AI credits belong to the signed-in Google account and are shared across all browsers/devices signed into that account. Google does not split or attribute billing per person within one shared account.
- **Tiers & Allowances (Documented Examples — Always Verify Live):**
  - Free tier includes a small daily complimentary credit allowance (documented as ~50 free credits/day in current public guides).
  - Paid Google AI plans (Plus / Pro / Ultra) bundle larger monthly credit allocations (e.g., AI Ultra tiers documented at 10,000 or 25,000 monthly credits) plus top-up packs via `one.google.com/ai/credits`.
- **Dynamic Per-Generation Quotes in Flow UI:**
  - Google Flow covers video generation (Veo family) and image generation/editing (Imagen / Nano Banana workflows).
  - Cost varies by model variant, output count, resolution/upscaling (e.g., 720p / 1080p / 4K), audio toggle, and clip duration.
  - Public guides note that Flow displays a visible credit quote in the prompt bar or generate action prior to submission. Where reliably visible in the DOM, this can be captured as `ui_quote_credits` (alongside the backend's versioned rate-table calculation), **without** hardcoding rates in the extension.

## 3. Safe Observable UI Signals vs. Prohibited Signals

### Permitted (`source = "ui_observation"`)
- Confirmed click/submit on an **enabled** generate/create button (guarding against disabled clicks or empty-prompt validation failures).
- Visible UI metadata around the active workspace/prompt controls:
  - Selected product/surface (video vs. image)
  - Visible model label (e.g., `Veo ...`, `Imagen ...`)
  - Visible mode & settings (aspect ratio, output count selector, duration/quality badge)
  - Visible pre-submit credit quote badge, if shown in DOM (`ui_quote_credits`)
  - Visible shared-account balance badge in the Flow header, if shown in DOM (logged only as a `ui_observed` snapshot, never claimed as per-user billing)
- Visible Google profile name and email from the account control, attached to balance snapshots for account attribution.
- Visible generation card lifecycle transitions in the DOM (`pending` -> `completed` / `failed` / `cancelled`) and observed output card count.
- Tab correlation (`tab_session_id`) so concurrent tabs on the same computer do not cross-correlate results.

### Explicitly Prohibited
- Reading or transmitting Google passwords, cookies, `Authorization` headers, OAuth tokens, or `localStorage`/`IndexedDB` auth material.
- Intercepting or replaying Flow's internal XHR/fetch network requests (`webRequest` / `debugger` / injected `fetch` monkeypatching against private endpoints).
- Parsing browser console warnings (e.g., `link preload`) or minified JS error strings / UUID-like error fragments as generation IDs or billing proof.
- Capturing prompt text or generated media URLs by default.

## 4. Known Gaps & TODOs Before Milestone D (Live Detector)

- **TODO (Live DOM Inspection):** Exact Flow DOM selectors (`data-testid`, `aria-label`, role hierarchy, and credit-badge container) are **not** invented here. Before enabling the live detector in Milestone D, inspect an authenticated Flow session in Chrome DevTools and populate the versioned selector manifest (`selector_version`).
- **TODO (Refund Policy Verification):** Verify under current Google Flow terms/UI how failed generations handle credit refunds so `credit_estimates.refund_estimate` defaults accurately (`pending` until balance snapshot confirms or admin resolves).
- **Mitigation Implemented:** Backend + Dashboard will ship with a **Simulated Event Mode** and a **Remote Selector Manifest** endpoint (`GET /api/v1/extension/config`) so the system is testable end-to-end before live Flow DOM selectors are locked in, and selector updates never require reinstalling the extension across office PCs.
