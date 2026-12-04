# Implementation Plan – Google Flow Credit Tracker

## Milestones

| Milestone | Scope | Status |
|---|---|---|
| **A – Discovery** | Verify Flow URLs, credit model, safe signals, and gaps (`docs/discovery.md`). | Complete |
| **B – Foundation** | Repo scaffold, PostgreSQL/SQLite-portable SQLAlchemy models, Alembic migrations, admin JWT auth, dynamic N-user & N-device management, one-time pairing codes, hashed revocable device tokens, audit log, and multi-user/multi-device integration tests. | Complete |
| **C – Chrome Extension MVP** | MV3 TypeScript extension: `crypto.randomUUID()`, `chrome.storage.local`, 1-click pairing payload/code, heartbeat, active-user/project tag popup, pause/resume, offline retry queue. | Complete |
| **D – Flow Detector & Mock Playground** | Centralized remote-configurable `selectors.ts`, `MutationObserver` lifecycle tracker, multi-tab correlation, orphan timeout (`unknown`), detector health telemetry, plus local Mock Flow HTML playground. | Complete |
| **E – Accounting & Reconciliation** | Versioned rate matching engine, unknown-rate queue + retroactive re-pricing, refund states, balance snapshots (manual + `ui_observed`), reconciliation runs, pro-rata settlement view. | Complete |
| **F – Admin Dashboard (React + Vite)** | Overview KPIs, dynamic per-user & per-project breakdowns (Recharts), device/pairing console, event review & manual corrections, rate manager, reconciliation & CSV export, audit log. | Complete |
| **G – Hardening & Deployment** | Docker Compose (`postgres`, `backend`, `frontend`, `caddy`), backup scripts, security review, and office rollout guide. | Complete |

## Key Architectural Decisions Included from Review
1. **Unbounded N Users & M Devices:** Zero hardcoded user/device limits; tested with 5+ users and 7+ devices (including multi-device users).
2. **Database Portability:** Standard SQLAlchemy 2.0 + Alembic migrations supporting PostgreSQL 16 in production/Docker and SQLite for friction-free local dev/testing.
3. **Exact Decimal Precision:** `NUMERIC(12, 4)` for all credit estimates, rates, budgets, and balance snapshots.
4. **Device Token Least Privilege:** Device tokens are SHA-256 hashed at rest, revocable, and scoped strictly to device heartbeat/config/event submission and `GET /api/v1/device/me`.
5. **1-Click Pairing Payload:** Pairing code creation returns both a short human code and an encoded pairing bundle (`api_url` + `code`) for fast setup across office computers.
