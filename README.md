# Google Flow Credit Tracker

Private team attribution, estimated credit ledger, and shared-account reconciliation system for teams sharing a single Google AI / Google Flow account across multiple Chrome computers.

> **Accounting Boundary:** Google sees one shared account and provides account-level credit balances only. This system attributes **observed UI generation activity** to registered devices and assigned team members, calculates **estimated credits** using versioned admin rates, and reconciles team estimates against account-level balance snapshots.

## Project Structure

```text
flow-credit-tracker/
├── extension/          # Chrome Extension (Manifest V3, TypeScript)
├── backend/            # FastAPI + SQLAlchemy + Alembic API
├── frontend/           # React + TypeScript + Vite + Recharts Admin Dashboard
├── infra/              # Docker Compose, Caddyfile, env.example
└── docs/               # Discovery, implementation plan, Mock Flow Playground
```

---

## 1. Local Development Quick Start

### Backend (FastAPI)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy ..\infra\env.example .env
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### Admin Dashboard (React + Vite)
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` and sign in using the bootstrap admin credentials from `.env` (default `admin@example.com` / `ChangeMeNow123!` — change immediately in production).

### Chrome Extension (MV3)
```powershell
cd extension
npm install
npm run build
```
1. Open Chrome $\rightarrow$ `chrome://extensions` $\rightarrow$ enable **Developer mode**.
2. Click **Load unpacked** and select `extension/dist`.
3. In the Admin Dashboard (**Users & Devices** tab), create your team members and generate a **1-Click Pairing Bundle** for each computer.
4. Open the Extension **Options** page on each computer, paste the Pairing Bundle, and click **Pair with Bundle**.

---

## 2. Production VPS Deployment (Docker Compose + Caddy HTTPS)

1. Copy `infra/env.example` to `infra/.env` and set strong values for:
   - `DATABASE_URL=postgresql+psycopg://flowtracker:<STRONG_DB_PASS>@postgres:5432/flow_tracker`
   - `POSTGRES_PASSWORD=<STRONG_DB_PASS>`
   - `SECRET_KEY` (64+ random characters)
   - `ADMIN_BOOTSTRAP_PASSWORD`
   - `PUBLIC_API_URL=https://flow-tracker.yourcompany.com`
   - `DOMAIN=flow-tracker.yourcompany.com`
2. Launch all services:
   ```bash
   cd infra
   docker compose up -d --build
   ```
3. Caddy automatically provisions TLS certificates for `DOMAIN` and routes `/api/*` + `/health` to FastAPI and `/` to the Admin Dashboard.

### PostgreSQL Backup & Restore
- **Backup:**
  ```bash
  docker compose exec -T postgres pg_dump -U flowtracker flow_tracker | gzip > backup_$(date +%F).sql.gz
  ```
- **Restore:**
  ```bash
  gunzip -c backup_YYYY-MM-DD.sql.gz | docker compose exec -T postgres psql -U flowtracker -d flow_tracker
  ```

---

## 3. Verification & Testing

- **Backend tests:** `cd backend && pytest -v`
- **Extension typecheck, build & tests:** `cd extension && npm run typecheck && npm run build && npm test`
- **Frontend typecheck & build:** `cd frontend && npm run typecheck && npm run build`
- **Mock Flow Playground:** Open `docs/mock-flow-playground.html` to test simulated UI card lifecycles locally before configuring live Flow selectors via `/api/v1/extension/config`.

## Documentation

- [Discovery & Signal Boundaries](docs/discovery.md)
- [Implementation Plan](docs/implementation-plan.md)
- [Mock Flow Playground](docs/mock-flow-playground.html)
