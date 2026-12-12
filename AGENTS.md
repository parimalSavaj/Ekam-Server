# Server implementation instructions

These are deliberate project instructions for every change inside this server repository. Follow the documents in `rules/` when building or modifying backend features. The local files are the source of truth.

## Read before implementation

Read all documents in `rules/general/` before the first implementation in a task. Then read the detailed documents relevant to the files being changed:

| Work | Local rule documents |
| --- | --- |
| Use cases and DTOs | `modules/application-rules.md` |
| Routes, controllers, Zod validation | `modules/presentation-rules.md` |
| Every route addition, path change, removal, or router mount change | `shared/route-path-rules.md` |
| Dependency wiring | `modules/factory-rules.md` |
| Repositories and SQL | `infrastructure/repositories-rules.md` |
| Third-party integrations | `infrastructure/external-services-rules.md` |
| Entities, enums, value objects | Corresponding files in `domain/` |
| Schema changes and seeds | `database/migration-rules.md` |
| Workers and job registration | `jobs/worker-rules.md` |
| Shared services and queues | `shared/services-rules.md`, plus `shared/queue-service-rules.md` for queues |
| Database service, connection config, pooling | `shared/database-service-rules.md` |
| Configuration, errors, middleware, type augmentation | Corresponding files in `shared/` |
| Every API addition, change, or removal | `shared/swagger-rules.md` |

All paths in this table are relative to `rules/`. Explicitly read the relevant documents; these are plain Markdown rules with no tool-specific metadata.

## Repository independence

- This is a fresh standalone server repository. Own all packages, lockfiles, source files, scripts, and configuration here.
- Never import code, load environment files, or resolve dependencies from sibling repositories.
- Create local `.env` configuration only when needed, ignore real environment files, and maintain a local `.env.example` with placeholders.
- Only create files, folders, methods, dependencies, and services needed by the current authorized feature. Do not generate the entire example architecture upfront.

## Architecture baseline

- Use strict TypeScript targeting ES2022, native ESM (`"type": "module"`), and `NodeNext` for both modules and module resolution. Do not compile to CommonJS.
- Use `.js` extensions in relative imports, including type-only imports and explicit `/index.js` for directory entry points. Use `import type` for types and `import.meta.url` for module-relative paths. These rules also apply to illustrative import snippets in older rule documents.
- Keep domain code pure. Put SQL and provider calls in infrastructure; put business orchestration in use cases or workers.
- Feature flow: route -> factory-wired controller -> use case -> repository interface. Inject interfaces into use cases and workers; instantiate concrete infrastructure in module factories or the job registry.
- Use one request/response DTO file and one use case per operation. DTOs are classes with private constructors and `fromRequest`/`toResponse` factories. Keep controllers thin.
- Centralize environment parsing in `src/shared/config/index.ts`, validate with Zod at startup, and use structured logging without secrets.
- Update Swagger paths and schemas in the same change as the endpoint. Keep documentation consistent with the actual auth scheme, response format, and transport.

## Clarifications for rule examples

These clarifications take precedence over conflicting summaries or illustrative snippets in the rule documents:

1. Transactions belong to use cases (or workers for async atomic work). Repository methods may accept an optional `PoolClient` as the final parameter; they never own transaction boundaries. Acquire one client, use it for every participating operation, rollback on failure, and always release it. Preserve the original failure if rollback also fails.
2. Add timestamps and soft delete according to the table's lifecycle. Do not force `deleted_at` onto every table. Filter active rows in repositories and use partial unique indexes when soft delete is selected.
3. Domain objects have no HTTP awareness. HTTP error primitives stay independent; the HTTP error handler may depend on the logger interface and validated configuration. Repositories still receive only `IDatabaseService` in their constructors.
4. Request DTOs may import the Express `Request` type for extraction; use cases must not accept Express request/response objects. Service types and repository row types may be imported where the detailed rules explicitly allow them.
5. Users, organizations, memberships, JWTs, auth providers, queues, and example methods are illustrations, not approved feature requirements. Do not create those features or select providers merely because examples mention them. Value objects have no identity; relationship-row IDs belong to persistence when needed.
6. Keep job contracts and worker code local if background processing is implemented here. The queue backend and deployment arrangement remain decisions for the relevant feature; do not create a separate repo for the worker. Queue adapters must actually enforce retryable versus non-retryable behavior, not merely log the distinction.
7. Use OpenAPI path templates such as `/users/{id}`, matching the real route and base path. Auth documentation must describe the scheme actually implemented, rather than assuming JWT bearer auth.
8. Prefer explicit rules over inconsistent example snippets. Create migrations through the local generator once initialized. Applied migrations are append-only; do not assume an existing database is disposable.

Human instructions in the current task take precedence over repository guidance. Record deliberate architectural changes here and update the corresponding rule documents so future work stays consistent.

## Better Auth integration boundary

- Google-only authentication is implemented by Better Auth. Its protocol routes in `modules/auth/presentation/auth.routes.ts` delegate directly to the library handler; no duplicate DTOs, controllers, password logic, JWT service, or repositories are needed for those routes.
- `infrastructure/auth/create-auth.ts` owns provider and adapter configuration. The shared `AuthService` is a deliberate integration facade allowed to import that factory and its inferred types. `server.ts` composes it with the existing managed PostgreSQL pool via `DatabaseService.getAuthPool()`; only DatabaseService closes that pool.
- Authentication uses database-backed cookie sessions. `AuthMiddleware.requireSession()` checks Better Auth sessions for application routes, rather than the JWT examples in older rules. Future application endpoints retain the normal controller/use-case/repository architecture.
- On success `requireSession()` sets `req.user = { userId }` (typed in `shared/@types/express.d.ts`, `AuthenticatedUser` in `shared/services/auth/auth.types.ts`); without a session it forwards `UnauthorizedError`. Request DTOs read the acting user only from `req.user`, never from the body, params or query.
- Better Auth owns validation and unwrapped responses under `/api/auth`. Its OpenAPI plugin provides the live auth contract at `/api/auth/open-api/generate-schema`; the application Swagger contract links to it instead of duplicating library endpoints. No email/password, account linking, or token retrieval APIs are exposed.
- SQL lives in `server/migrations/`, with scripts under `server/scripts/database/`. The runner owns migration transactions, checksums and an advisory lock. `schema_migrations` uses its migration filename as the natural primary key (exception to entity UUID IDs).
- Auth IDs are UUIDs generated in the application through Better Auth's `generateId` callback. This library boundary replaces the illustrative `IIdService` requirement; all auth timestamp columns use TIMESTAMPTZ.
- Runtime code reads only this server's own configuration (`server/.env`).
- Login rate limiting uses Better Auth's database storage (`rate_limits` table, `rateLimit.storage: "database"`), not memory, so counts survive restarts and are shared across instances. The limits come from config `auth.rateLimit` (`AUTH_RATE_LIMIT_WINDOW_SECONDS`, `AUTH_RATE_LIMIT_MAX`, `AUTH_LOGIN_RATE_LIMIT_MAX`). `TRUSTED_PROXIES` (config `security.trustedProxies`) feeds both Better Auth's `advanced.ipAddress.trustedProxies` and Express's `trust proxy`; leave it unset only when clients connect directly.
- Work the application must do around auth events is passed to `createAuth` as `AuthHooks` (`shared/services/auth/auth.types.ts`), built by `modules/auth/auth.factory.ts` and composed in `server.ts`. `beforeDeleteUser` runs `DeleteUserFilesUseCase`, which deletes the user's stored files before the library deletes any rows; it takes the user id directly because it is called by the library, not by an HTTP route.
- `SecurityHeadersMiddleware` (`shared/middlewares/`) is the first middleware in `app.ts` and sets the protective response headers; `HttpSecurityOptions` carries the proxy list and the HSTS flag from config.

## Application API conventions

- `express.json({ limit: "10kb" })` is mounted in `app.ts` after the Better Auth routes, which read their own request bodies. Keep it after them. Body-parser failures are mapped to 400 and 413 by `ErrorHandler`.
- Application IDs are UUIDv7 values (timestamp prefix plus random bits, generated with the pinned `uuid` package) from `IIdService` (`shared/services/id/`), injected into use cases. They fit the `UUID` column type, so no schema change is involved. Better Auth's own IDs still use `randomUUID()` in `create-auth.ts`.
- `ValidationMiddleware` returns the Zod issue messages to the client, so schemas must carry readable custom messages.
- Workspaces (`modules/workspaces`, routes under `/api/workspaces`) belong to one user through `workspaces.owner_id` (`ON DELETE CASCADE`, hard delete). Every query is scoped by the owner's id, and another user's workspace answers 404, exactly like a missing one. A user may own at most 50 workspaces (`workspaces.maxPerUser`, set directly in `src/shared/config/index.ts`, not an env variable); create counts and inserts in one transaction that locks the user's row, so parallel requests cannot pass the limit, and answers 409 at the limit. There are no membership or role tables yet; add them with the approved Team Collaboration or RBAC feature, backfilling from `owner_id`.

- Sources (`modules/sources`, routes under `/api/workspaces/:workspaceId/knowledge-bases/:knowledgeBaseId/sources`) belong to one knowledge base through `sources.knowledge_base_id` (`ON DELETE CASCADE`, hard delete). Ownership follows the knowledge base rules: create and list check the knowledge base with `IKnowledgeBasesRepository.findByIdInWorkspaceOfOwner`, delete scopes its SQL to the workspace owner. Anything not reachable by the caller answers 404. Intake only stores: status is `stored`, and nothing is read, fetched or processed. Types are `pdf`, `web_page` and `text_file`; a web page keeps its normalized address in `url`, a file keeps `storage_key`, `size_bytes` and `content_type`, and a database CHECK enforces that split. Files do not pass through the API. Adding files is three or four calls: `POST .../sources/files/upload-urls` (checks name, type and size for up to 20 files and answers, in request order, with an upload link or a reason for each file; no database row is created), the browser then sends each file straight to object storage, and `POST .../sources/files/confirm` (per file: reads the stored file, checks its size and content, copies it from the temporary key to its permanent key and inserts the `stored` source). `DELETE .../sources/files/uploads/{uploadId}` cancels an upload and is safe to repeat. Every file has its own result, so one bad file does not fail the others.
  - A file of `MIN_PART_BYTES` (8 MiB) or less gets `kind: "single"`: a presigned POST link, signed for `UPLOAD_MAX_FILE_MB` (default 50) and the content type of the file's extension, so storage enforces both. The browser sends it as a multipart form with the returned fields first and the file last.
  - A bigger file gets `kind: "multipart"`: the file is cut into parts of at least `MIN_PART_BYTES`, at most `MAX_MULTIPART_PARTS` (100, `infrastructure/external-services/storage/storage.types.ts`) of them, and each part gets its own presigned PUT link, signed for that part's exact size so storage rejects a part sent with a different size. The browser sends every part with PUT, keeps the `ETag` response header of each, then calls `POST .../sources/files/uploads/{uploadId}/complete` with every part number and its ETag; storage joins the parts into one object at the temporary key. That call is retried safely: if no multipart upload is in progress for the id, the server checks whether the object already exists at the key (a previous call's response was lost, not a never-started upload) before answering 400. Cancelling an upload (and a later file in the same `upload-urls` request failing) aborts any multipart upload in progress for its key, so parts never outlive the request that started them.
  - The source type comes from the file extension through `SourceFileMapper` (`modules/sources/mappers/source-file.mapper.ts`), and the content is checked at confirm (PDFs must start with `%PDF-`, text files must not contain zero bytes); a file that fails is deleted. Keys come from `SourceStorageKeyMapper`: an upload lives at `tmp/{knowledgeBaseId}/{uploadId}` until it is confirmed and then at `knowledge-bases/{knowledgeBaseId}/sources/{sourceId}`. The server builds both keys itself and never accepts a key from the client, and the key never contains the user's file name. There is no worker and no pending row: files that are never confirmed are deleted by a bucket lifecycle rule on the `tmp/` prefix (1 day, the smallest unit), and abandoned multipart uploads (a closed tab, a crashed browser) by a second lifecycle rule that aborts incomplete multipart uploads after 1 day. The local `silo-init` container creates both rules; for Amazon S3 create them once, together with a CORS rule that allows POST and PUT from `CLIENT_URL` and exposes the `ETag` response header (the browser must read it to complete a multipart upload). Because of the `tmp/` rule a late confirm answers "not found or has expired" for that file instead of failing the request.
- Object storage is the S3-compatible `StorageExternalService` (`infrastructure/external-services/storage/`, `@aws-sdk/client-s3`). It receives its settings through the module factory, because `server.ts` loads `config` dynamically and external services must not import it at module load. Amazon S3 in production, a local Silo container (`local-storage` profile, the maintained community fork of MinIO, image pinned in `docker-compose.yml`) in development; the official MinIO community images are no longer published. `@aws-sdk/s3-presigned-post` signs the single-file upload link and `@aws-sdk/s3-request-presigner` signs each multipart part link. It uses a second client for `S3_PUBLIC_ENDPOINT`, the storage address as the browser reaches it (inside Docker the server reaches Silo as `http://silo:9000` but the browser as `http://localhost:9000`); it defaults to `S3_ENDPOINT`. Storage and the database cannot share a transaction, so the order is: copy to the permanent key, then insert (the copy is removed if the insert fails), then remove the temporary file (a failure is logged and left to the lifecycle rule). Deleting a source deletes the row then the file (a file that cannot be removed is logged, never fails the request). Deleting a knowledge base or a workspace removes its files the same way (the storage keys are read before the rows are deleted). Deleting an account removes the files first and stops if storage fails. A multipart `completeMultipartUpload` call that storage refuses (`InvalidPart`, `InvalidPartOrder`, `EntityTooSmall`, `NoSuchUpload`, `MalformedXML`) returns false to the use case, which answers 400; any other storage failure is rethrown as a 500 instead of being treated as the caller's mistake. Known gap: a file that storage fails to delete after its row is gone is only logged and stays in storage; an orphan sweep is still needed.
- Phase B (processing) must not trust stored web page addresses: fetch with SSRF protection (block private, loopback and link-local addresses, re-check after redirects), because intake only validates the scheme.
- Knowledge bases (`modules/knowledge-bases`, routes under `/api/workspaces/:workspaceId/knowledge-bases`) belong to one workspace through `knowledge_bases.workspace_id` (`ON DELETE CASCADE`, hard delete). Until membership and roles exist, "may act on a knowledge base" means "owns its workspace": create and list check the workspace with `IWorkspacesRepository.findByIdAndOwnerId`, and get, update and delete scope the SQL with an `EXISTS` on `workspaces.owner_id`. A missing knowledge base, one in another workspace, and one in someone else's workspace all answer 404. When Team Collaboration or RBAC arrives, replace those owner checks with the membership and role check in one place (the use cases and `OWNS_WORKSPACE` in the repository). Names are not unique, and descriptions are optional (up to 500 characters, empty means `null`). A workspace holds at most `knowledgeBases.maxPerWorkspace` of them (set directly in `src/shared/config/index.ts`, not an env variable); create counts and inserts in one transaction that locks the workspace row, and answers 409 at the limit. The list is paginated with `page` and `pageSize` (validated and defaulted by `ValidationMiddleware.validateQuery`) and returns the `total`; use the same shape for other paginated lists.

## Completion checks

- Once the TypeScript toolchain exists, run the local `npx tsc --noEmit` after code changes; it must pass with zero errors. Use only dependencies installed in this repo.
- Run relevant local build/tests for the behavior changed. Keep API docs and `.env.example` synchronized when applicable.
- If a check cannot run because the toolchain is not initialized, say so rather than borrowing another repo's tooling or claiming it passed.
- Stop every server or worker process started for testing, including on failure. Do not stop unrelated user-started processes.
