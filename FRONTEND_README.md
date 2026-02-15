# ROSCA Frontend

Minimal frontend for the ROSCA (Rotating Savings & Credit Association) demo. Connects to a thin API server via HTTP only; no backend (rosca-deployment) files are modified.

## One command to run

From the **project root** (folder containing `server/`, `frontend/`, `rosca-deployment/`):

```bash
# First time only: install dependencies
npm run install:all

# Run API + frontend (one command)
npm run dev
```

Then open **http://localhost:5173**. The API runs at **http://localhost:3001**.

## API config

- Frontend uses `VITE_API_BASE_URL` (default: `http://localhost:3001`). Set in `.env` or when building.
- API server reads `rosca-deployment/deployment_info.txt` and proxies to Algorand TestNet.

## Endpoints (API server)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/info` | Deployment info (app ID, escrow, creator, weekly amount) |
| GET | `/api/application/:id` | Algorand application state (proxy) |
| GET | `/api/account/:address` | Algorand account (proxy) |
| GET | `/api/status` | Algorand node status |

## Pages

- **Home** — Loads deployment info from API, shows contract details, “View circle state”.
- **View** — Enter App ID (or use default from info), shows global state: status, round, weekly amount, members, early-payout vote counts.

Loading, error, and success states are shown. All data comes from the API (no direct backend imports).
