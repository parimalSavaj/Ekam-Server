import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { inject } from "vitest";
import { App } from "../../src/app.js";
import type { StorageOptions } from "../../src/infrastructure/external-services/storage/storage.types.js";
import { DatabaseService } from "../../src/shared/services/database/database.service.js";
import { IdService } from "../../src/shared/services/id/id.service.js";
import type { ILoggerService } from "../../src/shared/services/logger/logger.service.interface.js";
import { FakeAuthService, loggedInAs } from "./fake-auth.service.js";
import { TestStorage } from "./test-storage.js";

/** Keeps the test output readable. Tests check answers and saved data, not log lines. */
const silentLogger: ILoggerService = {
  info: () => {},
  error: () => {},
  runWithRequestId: (_requestId, callback) => callback(),
};

/** What a test can change. Anything left out gets the normal value. */
export type TestAppOptions = {
  /**
   * For example an address where nothing runs, to test that the database is down. The database is shared by every
   * app of one test file and made by the first one, so give this only in a test file of its own.
   */
  databaseUrl?: string;
  /** For example an address where nothing runs, to test that storage is down. */
  storage?: Partial<StorageOptions>;
  maxWorkspacesPerUser?: number;
  maxKnowledgeBasesPerWorkspace?: number;
  maxSourcesPerKnowledgeBase?: number;
  maxFileBytes?: number;
  maxLinkRequestsPerMinute?: number;
};

export type TestRequestOptions = {
  /** The id of the user who sends the request. Left out, the request is not logged in. */
  as?: string;
  /** Sent as JSON. */
  body?: unknown;
};

/** An answer of the API: data when it worked, message when it did not. */
export type TestAnswer<T> = {
  status: number;
  data: T;
  message: string | undefined;
};

/**
 * The real app on a free port, with the temporary database and storage and the fake login.
 * Start it in beforeAll and close it in afterAll. All test files share one database, so a test
 * creates its own users and never counts on the database being empty.
 */
export class TestApp {
  private constructor(
    private readonly server: Server,
    /** For seeds, and for checking what was really saved. */
    readonly db: DatabaseService,
    readonly url: string,
    /** The real temporary storage, also when the app was given another storage address. For checks and seeds. */
    readonly storage: TestStorage,
  ) {}

  static async start(options: TestAppOptions = {}): Promise<TestApp> {
    const db = DatabaseService.getInstance(silentLogger, {
      connectionString: options.databaseUrl ?? inject("databaseUrl"),
      poolMax: 10,
      connectionTimeoutMs: 10_000,
      idleTimeoutMs: 30_000,
      statementTimeoutMs: 30_000,
    });
    const app = App.create(
      silentLogger,
      false,
      new FakeAuthService(),
      "http://localhost:3000",
      db,
      IdService.getInstance(),
      { ...inject("storageOptions"), ...options.storage },
      {
        maxFileBytes: options.maxFileBytes ?? 50 * 1024 * 1024,
        maxLinkRequestsPerMinute: options.maxLinkRequestsPerMinute ?? 30,
      },
      options.maxWorkspacesPerUser ?? 15,
      options.maxKnowledgeBasesPerWorkspace ?? 50,
      options.maxSourcesPerKnowledgeBase ?? 200,
      { trustedProxies: [], enableHsts: false },
    );

    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    return new TestApp(server, db, `http://127.0.0.1:${port}`, new TestStorage());
  }

  /** Saves a new user and returns the id. Use it as "as" in request(). The seed that creates a user also deletes it. */
  async createUser(): Promise<string> {
    const id = randomUUID();
    await this.db.insert("INSERT INTO users (id, name, email) VALUES ($1, $2, $3)", [id, "Test user", `${id}@example.test`]);
    return id;
  }

  /** Sends a real HTTP request to the app. T is the type of the data a successful answer carries. */
  async request<T = unknown>(method: string, path: string, options: TestRequestOptions = {}): Promise<TestAnswer<T>> {
    const response = await fetch(`${this.url}${path}`, {
      method,
      headers: {
        ...(options.as === undefined ? {} : loggedInAs(options.as)),
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const answer = (await response.json()) as { data: T; message?: string };
    return { status: response.status, data: answer.data, message: answer.message };
  }

  /** Also closes the database, which every app in one test file shares. Close them together, at the end. */
  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>(resolve => this.server.close(() => resolve()));
    this.storage.close();
    await this.db.close();
  }
}
