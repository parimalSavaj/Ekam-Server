import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";

describe("GET /health", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await TestApp.start();
  });

  afterAll(async () => {
    await app?.close();
  });

  it("answers OK when the server is running", async () => {
    const response = await fetch(`${app.url}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ statusCode: 200, data: { status: "ok" } });
  });
});
