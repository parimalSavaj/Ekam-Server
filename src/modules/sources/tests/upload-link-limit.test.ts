import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import { requestLinks } from "./file-upload.helpers.js";
import { removeSourcesSeed, seedSources, type SourcesSeed } from "./seed/sources.seed.js";

/** The real limit: 30 requests for upload links in any 60 seconds. */
const LIMIT = 30;

describe("Upload link limit (the last 60 seconds)", () => {
  let app: TestApp;
  let seed: SourcesSeed;

  beforeAll(async () => {
    app = await TestApp.start({ maxLinkRequestsPerMinute: LIMIT });
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    seed = await seedSources(app);
  });

  afterEach(async () => {
    if (seed) await removeSourcesSeed(app, seed);
  });

  /** Saves earlier requests of user A, each given as how many seconds ago it was sent. */
  async function earlierRequests(secondsAgo: number[]): Promise<void> {
    await app.db.insert(
      `INSERT INTO upload_link_limits (user_id, request_times)
       VALUES ($1, ARRAY(SELECT NOW() - make_interval(secs => s) FROM unnest($2::float8[]) AS s ORDER BY 1))`,
      [seed.userA, secondsAgo],
    );
  }

  async function savedTimes(): Promise<number> {
    const row = await app.db.selectOne<{ count: number }>(
      "SELECT cardinality(request_times) AS count FROM upload_link_limits WHERE user_id = $1",
      [seed.userA],
    );
    return row?.count ?? 0;
  }

  async function ask(): Promise<number> {
    const answer = await requestLinks(app, seed.userA, seed.knowledgeBaseA, [{ name: "a.txt", sizeBytes: 10 }]);
    return answer.status;
  }

  it("does not start again from zero when a minute is over", async () => {
    // One request 61 seconds ago, then 29 requests 5 seconds ago. With a counter that started again every
    // minute, 30 more would be allowed now. Only the 29 recent ones count, so there is room for exactly 1.
    await earlierRequests([61, ...Array<number>(LIMIT - 1).fill(5)]);

    const statuses = [await ask(), await ask(), await ask()];

    expect(statuses).toEqual([200, 429, 429]);
  });

  it("allows exactly the limit when many requests arrive at the same moment", async () => {
    const answers = await Promise.all(
      Array.from({ length: LIMIT + 5 }, () =>
        requestLinks(app, seed.userA, seed.knowledgeBaseA, [{ name: "a.txt", sizeBytes: 10 }])),
    );

    expect(answers.filter(answer => answer.status === 200)).toHaveLength(LIMIT);
    expect(answers.filter(answer => answer.status === 429)).toHaveLength(5);
    expect(await savedTimes()).toBe(LIMIT);
  });

  it("allows requests again once the earlier ones are older than 60 seconds", async () => {
    await earlierRequests(Array<number>(LIMIT).fill(61));

    expect(await ask()).toBe(200);
    // The old times are removed when the new one is saved.
    expect(await savedTimes()).toBe(1);
  });

  it("refuses at the limit and does not save the refused request", async () => {
    await earlierRequests(Array<number>(LIMIT).fill(30));

    expect(await ask()).toBe(429);
    expect(await savedTimes()).toBe(LIMIT);
  });

  it("allows the first request of a user", async () => {
    expect(await ask()).toBe(200);
    expect(await savedTimes()).toBe(1);
  });

  it("counts each user separately", async () => {
    await earlierRequests(Array<number>(LIMIT).fill(5));

    const answer = await requestLinks(app, seed.userB, seed.knowledgeBaseB, [{ name: "a.txt", sizeBytes: 10 }]);

    expect(answer.status).toBe(200);
  });
});
