# Testing Rules

Tests run with Vitest: `npm test` once, `npm run test:watch` while working. Docker must be running.

CI (`.github/workflows/ci.yml`) runs the type checks, the build and the tests on every push to `main` and every pull request. A red run means something is broken: fix it before more work goes on top.

## Where Things Live

```
src/modules/<name>/tests/          # The tests of one module
├── <subject>.test.ts
└── seed/<name>.seed.ts            # The data of these tests: insert and delete
.env.test                          # Fixed, fake settings (committed)
tests/setup/                       # Shared helpers, no tests
├── global-setup.ts                # Temporary database and storage, migrations
├── test-app.ts                    # TestApp: the real app on a free port, request() and createUser()
├── test-storage.ts                # TestStorage (app.storage): check, put and delete files in the temporary storage
└── fake-auth.service.ts           # Fake login: loggedInAs(userId)
```

- A test lives in the module it checks. Only code that several modules need goes in `tests/setup/`.
- Helpers that only the tests of one module use (for example the upload steps in `src/modules/sources/tests/file-upload.helpers.ts`) stay in that module's `tests/` folder, in a file that does not end in `.test.ts`.
- `tsconfig.json` leaves `tests/` folders out of the build. Application code never imports from them.

## How Tests Work

- Tests send real HTTP requests to the real app, with a real PostgreSQL and real S3 storage in temporary containers. Only the login is fake.
- Never connect a test to another database or storage. With `NODE_ENV=test` the server does not read `.env`. The setup reads the fixed values from `.env.test` and adds the addresses of the temporary containers itself.
- `.env.test` is committed, so every value in it is fake. A new required setting in `config` is added there too.
- All test files share one database and run at the same time. A test creates its own users and data, and never counts on an empty database.
- To test a limit, start `TestApp` with a small one (for example `maxWorkspacesPerUser: 3`).
- To test storage that is down, start `TestApp` with a storage address where nothing runs (for example `storage: { endpoint: "http://127.0.0.1:1" }`). It can share a test file with a normal app.
- To test a database that is down, start `TestApp` with `databaseUrl` pointing where nothing runs, in a test file of its own: every app of one file shares the database the first app made.
- To check files in storage, use `app.storage` (`exists`, `keys`, `put`, `deletePrefix`). It always reaches the real temporary storage, also in an app that was given another storage address.
- Silo (like MinIO) finds big files that are still arriving in parts only by their exact key, never by a folder prefix. `app.storage` takes care of this; keep it in mind when you list them another way.
- Start the app in `beforeAll` and close it in `afterAll`. Closing it also closes the database of that test file, so close only at the end.

## Test Data (Seeds)

- Each module has its own seed in `tests/seed/`. Modules do not share seeds, even when some code repeats. Only `createUser()` is shared.
- `seed<Name>(app)` runs in `beforeEach`, inserts the data and returns its ids. Every call makes new ids; never write a fixed id in a file, because tests run at the same time.
- `remove<Name>Seed(app, seed)` runs in `afterEach`, also when the test failed. Delete only what this seed created. Deleting its users also deletes their workspaces, knowledge bases and sources, but not files in storage: a seed that stores files deletes them too.
- Never empty a whole table, because other test files are using it.
- See `src/modules/workspaces/tests/` for an example.

## Rules

- A test name says what the user sees: "hides a workspace from another user".
- Check the answer, and check the saved data when the answer alone does not prove it.
- A new feature or a fixed bug comes with its tests in the same change.
- Run `npm run typecheck:tests` after changing a test, because Vitest does not check types.
- A test that sends requests at the same moment (limits, confirming twice) is run a few times before it is committed, so a test that only sometimes passes is found early.
