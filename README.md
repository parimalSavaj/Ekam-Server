# Ekam server

Standalone Express + TypeScript backend using native ESM. TypeScript targets ES2022 with NodeNext modules and resolution. Requires Node.js 22 or newer.

## Run locally

From this repository:

```bash
npm install
npm run dev
```

Create this repository's `.env` from `.env.example` before starting locally, then set `HOST`, `PORT`, and `NODE_ENV`. All three are required and validated at startup; there are no silent defaults. The example uses `http://127.0.0.1:5000`. Startup requires the configured PostgreSQL database and Google auth settings. The health endpoint itself remains a liveness check.

Local development reads only this server's `.env`, without overriding variables already set by the process. Tests do not read it; they use `.env.test`. The file is optional when the process provides every required setting.

## Health check

```bash
curl http://127.0.0.1:5000/health
```

Returns HTTP 200 with:

```json
{"statusCode":200,"data":{"status":"ok"}}
```

This only says the process is alive. A host may restart the server when it fails. To check whether the server can really work, use:

```bash
curl http://127.0.0.1:5000/ready
```

| Answer | Meaning |
| --- | --- |
| 200, `"status":"ready"` | The database and file storage work |
| 200, `"status":"degraded"` | Storage is down. Login and lists work, adding files does not |
| 503, `"status":"unavailable"` | The database is down, so nothing works |

Use `/ready` for traffic decisions and alerts, not for restarts: a restart does not repair a database. The result is used again for 5 seconds. Optional services are not checked.

Both routes live in `src/modules/system/health.routes.ts`, using the flat system-module structure specified by the rules. Its OpenAPI contract is exported from `src/shared/services/swagger/swagger.config.ts`.

## Validation and production

```bash
npm run typecheck
npm run build
npm start
```

Use Ctrl+C to stop a local server. SIGINT and SIGTERM trigger graceful shutdown. An error nobody caught is logged, then the server finishes open requests and exits with code 1 within 12 seconds. The host must start it again (`tsx watch` waits for a file change instead).

Every request gets a short id. It is in the `X-Request-Id` answer header, in every log line of that request (`requestId`), and in the body of answers with status 500 and above. The client shows it as "Error code", so search the logs for it. Logging uses the local singleton `LoggerService`; `app.ts` receives its interface from `server.ts`.

Development uses `tsx watch` to execute TypeScript with automatic restarts. Production builds with `tsc` and starts the emitted ESM with plain Node.js and source maps; no bundler or runtime TypeScript loader is required in production.

Use `.js` extensions in relative TypeScript imports (including `/index.js` for directory entry points) so emitted imports work directly in Node.js. Use `import type` for types. Local configuration resolves the server-local `.env` with `import.meta.url` in both source and compiled code.

For production, set `NODE_ENV=production`, `HOST`, and `PORT` through your hosting service, container, or process manager before running `npm start`. Production skips the local `.env` entirely and fails startup if required settings are missing or invalid. Choose `HOST` for the deployment network; containers commonly require `0.0.0.0` rather than the local-development loopback address. Keep real `.env` files out of Git.

## Tests

```bash
npm test
```

Docker must be running; `make start` is not needed. The tests start their own temporary PostgreSQL and storage containers and remove them afterwards, so your own data is never touched. The first run downloads the images and takes longer. Tests need Node.js 22.22 or newer.

| Command | What it does |
| --- | --- |
| `npm test` | Run every test once |
| `npm run test:watch` | Run again after each change |
| `npm run typecheck:tests` | Check the types of the tests |

Each module keeps its tests in `src/modules/<name>/tests/`, and shared helpers are in `tests/setup/`. The fixed settings are in `.env.test`, which is committed and holds only fake values. The rules are in `rules/general/testing-rules.md`.

The tests cover health and readiness, workspaces, knowledge bases, web page and file sources (upload links, big files in parts, confirm, cancel), the source list, deleting stored files, and deleting an account.

### CI

GitHub Actions (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request, on a temporary GitHub machine, not on your computer: `npm ci`, `typecheck`, `typecheck:scripts`, `typecheck:tests`, `build` and `npm test`. The tests start their containers with the runner's Docker and read only `.env.test`, so no secrets are needed. The result is shown next to each commit and in the repository's Actions tab. Run `npm test` before you push to find a failure first.

## Implementation rules

Read [AGENTS.md](AGENTS.md) before backend work. It defines how to load the local rules in [rules](rules), repository boundaries, and clarifications for the rule examples.

These are intentionally maintained project rules, not generated tool files. Keep them with this server repository so future feature work follows the same architecture in a standalone checkout.

Stop any agent-started server or worker after testing.

## Google-only authentication and migrations

Use the root `make start` to run pending migrations before the API starts. Migrations are SQL files in `migrations/`; `make migration name=description`, `make migrate`, and `make migration-status` run the server-owned tools in Docker. Inside this repo the equivalent npm scripts are `db:create-migration`, `db:migrate`, and `db:status`.

Configure `BETTER_AUTH_URL`, `CLIENT_URL`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET` using `.env.example`. Runtime reads only this server's configuration. Google redirects to `/api/auth/callback/google`. Email/password login, password reset, email change, account linking/unlinking and provider-token APIs are disabled. OAuth state is stored in `verifications`; no mail service is used.

Better Auth owns `/api/auth/*` and its native responses. Its generated contract is available at `/api/auth/open-api/generate-schema`, with a development reference UI at `/api/auth/reference`. The app Swagger metadata links to this contract. Profile updates, session listing/revocation, logout and fresh-session account deletion use the library APIs directly. Sessions last seven days, update daily, and are considered fresh for five minutes for sensitive operations. A missing/revoked/expired session is rejected by protected endpoints. Future application endpoints must apply `AuthMiddleware.requireSession()` explicitly.

Auth shares DatabaseService's managed pool and shutdown lifecycle. Generated UUID IDs and reviewed SQL use snake_case mappings and TIMESTAMPTZ. The migration runner owns transactions and a session-scoped advisory lock; hosted transaction pooling requires a direct/session-pooled `MIGRATION_DATABASE_URL`.

Login rate limits are stored in the `rate_limits` table (created by the `create-rate-limits-table` migration), not in server memory. Behind a reverse proxy set `TRUSTED_PROXIES` (see `.env.example`); the same list is used for Express's `trust proxy` setting and for finding the client IP. Every API response carries `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and, outside development, a deny-all `Content-Security-Policy`; `Strict-Transport-Security` is added in production.

Account deletion (`/api/auth/delete-user`) runs `DeleteUserFilesUseCase` first (wired by `AuthFactory`, passed to Better Auth as `AuthHooks.beforeDeleteUser`). It removes every stored source file of the user's workspaces, and only then does the library delete the rows. If storage fails the account is kept and the request fails, so nothing is half removed. Unconfirmed uploads under `tmp/` are cleared by the storage lifecycle rule within a day.

Run `npm run typecheck:scripts` to check migration tooling alongside application sources. `tsx` executes TypeScript scripts without type checking, so this separate development check catches type errors before running migrations.

## Workspaces API

Every endpoint requires the Better Auth session cookie and only touches the signed-in user's own workspaces. Responses use the standard `{ statusCode, data }` envelope; errors use `{ statusCode, message }`.

| Method | Path | Result |
| --- | --- | --- |
| `POST` | `/api/workspaces` | Create a workspace from `{ "name": "..." }` (1-100 characters, trimmed). Returns 201, or 409 when the user already owns 15 workspaces (`workspaces.maxPerUser` in `src/shared/config/index.ts`) |
| `GET` | `/api/workspaces` | `{ workspaces: [...] }`, oldest first |
| `GET` | `/api/workspaces/{id}` | One workspace |
| `PATCH` | `/api/workspaces/{id}` | Rename with `{ "name": "..." }` |
| `DELETE` | `/api/workspaces/{id}` | Permanently delete, including its knowledge bases, sources and stored files; returns `{ id }` |

A workspace owned by someone else is reported as 404, the same as a missing one. Deleting a user account deletes their workspaces. The schema comes from the `create-workspaces-table` migration (`make migrate`). The contract is in `src/shared/services/swagger/docs/workspaces.docs.ts`.

## Knowledge bases API

A knowledge base lives inside one workspace. Every endpoint requires the Better Auth session cookie and only works for workspaces the signed-in user owns. Responses use the same `{ statusCode, data }` / `{ statusCode, message }` envelopes as workspaces.

| Method | Path | Result |
| --- | --- | --- |
| `POST` | `/api/workspaces/{workspaceId}/knowledge-bases` | Create from `{ "name": "...", "description": "..." }`. `name` is 1-100 characters (trimmed); `description` is optional, up to 500 characters, and an empty one is stored as `null`. Returns 201, or 409 when the workspace already holds the most knowledge bases allowed (`knowledgeBases.maxPerWorkspace` in `src/shared/config/index.ts`) |
| `GET` | `/api/workspaces/{workspaceId}/knowledge-bases?page=1&pageSize=20` | One page: `{ knowledgeBases: [...], page, pageSize, total }`, oldest first. `page` starts at 1, `pageSize` is 1-100; both are optional (defaults 1 and 20). A page after the last one is empty |
| `GET` | `/api/workspaces/{workspaceId}/knowledge-bases/{id}` | One knowledge base |
| `PATCH` | `/api/workspaces/{workspaceId}/knowledge-bases/{id}` | Update `name` and/or `description`. At least one is required; a field that is left out stays unchanged, and an empty or `null` description clears it |
| `DELETE` | `/api/workspaces/{workspaceId}/knowledge-bases/{id}` | Permanently delete; returns `{ id }` |

A workspace or knowledge base that is missing, in another workspace, or owned by someone else is reported as 404. Names are not required to be unique. Deleting a workspace, or an account, deletes its knowledge bases. The schema comes from the `create-knowledge-bases-table` migration (`make migrate`). The contract is in `src/shared/services/swagger/docs/knowledge-bases.docs.ts`.
