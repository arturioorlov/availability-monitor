# Storage availability monitor

Track self-storage inventory, prices, promotions and availability over time. Compare snapshots, inspect changes on a React dashboard and export records for analysis. The bundled registry uses two fictional units in a single depot. It needs no external provider account.

## What's inside

| Part | Purpose |
| --- | --- |
| [Python backend](backend/src/storagemon) | FastAPI, SQLAlchemy, Alembic migrations, scheduled collection, alerts and a CLI |
| [Eight parsing adapters](backend/ADAPTERS.md) | Extract and normalize unit listings, area, prices and status from different HTML and structured formats |
| [Change detection](backend/src/storagemon/events.py) | Preserve the last known value across gaps and track listing arrivals, absences, price changes and availability |
| [Dashboard](frontend/src) | TypeScript, React and Vite views for inventory, trends, facilities and collection history |
| [Minimal Python example](examples/minimal/README.md) | Explore the snapshot model with the Python standard library |

The first successful run establishes a baseline. To simulate a change, edit one fictional price in [sources.yaml](backend/src/storagemon/sources.yaml), then repeat the seed and collection commands. Inspect the event history in the dashboard. A listing disappearing from a page is not evidence of a sale.

## Run the local example

Use Python 3.12 or later in a fresh virtual environment. Run the following from the repository root.

```sh
cd backend
python -m pip install -e ".[dev]"
alembic upgrade head
storagemon seed
storagemon run-source demo --dry-run
storagemon run-source demo
storagemon api
```

The dry run prints normalized listings. The next command persists them to local SQLite. Visit [the local API docs](http://127.0.0.1:7410/api/docs) while the API is running.

Open a second terminal at the repository root with Node.js 24 and npm.

```sh
cd frontend
npm ci
npm run dev
```

Open [the local dashboard](http://127.0.0.1:5173). Vite proxies API requests to the local backend. The map uses external basemap resources. The included records omit physical coordinates. For continuous polling, run `storagemon scheduler` in a separate terminal from the backend directory with the same environment.

## Connect your own data

Read the [adapter guide](backend/ADAPTERS.md) for input contracts and synthetic examples. Four adapters can read an explicitly configured public HTTPS page. The rest consume documents you supply. Original provider addresses, accounts, saved responses, live sessions and deployment configuration are excluded. Expect to adjust selectors and mappings for your own authorized sources.

Use a dedicated database. Seeding synchronizes the registry and can disable sources missing from the new file. The local example has authentication disabled. Keep it on loopback. Set `API_BASIC_USER`, `API_BASIC_PASSWORD` and `SESSION_SECRET` before connecting real records or making the dashboard accessible to others. See [configuration](backend/src/storagemon/config.py) for optional notifications, storage and collection settings. Keep credentials and real source settings outside Git.

## Tests

From `backend` run `python -m pytest -q`. From `frontend` run `npm test` and `npm run build`. The examples use synthetic inputs. No live provider access is required to try the bundled dataset.
