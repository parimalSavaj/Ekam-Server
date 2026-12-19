import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";

/** An address where nothing runs, so every request to it is refused at once. */
const NOTHING_RUNS_HERE = "http://127.0.0.1:1";

describe("GET /ready", () => {
  let app: TestApp;
  let appWithoutStorage: TestApp;

  beforeAll(async () => {
    app = await TestApp.start();
    appWithoutStorage = await TestApp.start({ storage: { endpoint: NOTHING_RUNS_HERE } });
  });

  afterAll(async () => {
    // Both apps share the database of this file, and closing an app closes it. So the database is closed last.
    await appWithoutStorage?.close();
    await app?.close();
  });

  it("answers ready when the database and storage work", async () => {
    const response = await fetch(`${app.url}/ready`);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      statusCode: 200,
      data: { status: "ready", checks: { database: "ok", storage: "ok" } },
    });
  });

  it("stays available, but reports degraded, when storage is down", async () => {
    const response = await fetch(`${appWithoutStorage.url}/ready`);

    // Login and lists still work without storage, so traffic must keep coming to the server.
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      statusCode: 200,
      data: { status: "degraded", checks: { database: "ok", storage: "down" } },
    });
  });
});
