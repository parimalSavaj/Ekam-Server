import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";

// A file of its own: the database is shared by every app of one test file, so it cannot be down for only one of them.
describe("GET /ready when the database is down", () => {
  let app: TestApp;

  beforeAll(async () => {
    // Nothing runs on port 1, so every connection is refused at once.
    app = await TestApp.start({ databaseUrl: "postgresql://test:test@127.0.0.1:1/ekam_test" });
  });

  afterAll(async () => {
    await app?.close();
  });

  it("answers unavailable, so no traffic is sent to the server", async () => {
    const response = await fetch(`${app.url}/ready`);

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      statusCode: 503,
      data: { status: "unavailable", checks: { database: "down", storage: "ok" } },
    });
  });

  it("still answers OK on /health, because a restart would not repair the database", async () => {
    const response = await fetch(`${app.url}/health`);

    expect(response.status).toBe(200);
  });
});
