import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import type { Source } from "./file-upload.helpers.js";
import {
  insertFile,
  insertKnowledgeBase,
  insertWebPage,
  removeSourcesSeed,
  type SeededKnowledgeBase,
  seedSources,
  type SourcesSeed,
} from "./seed/sources.seed.js";

type SourcePage = {
  sources: Source[];
  page: number;
  pageSize: number;
  total: number;
  summary: { total: number; totalSizeBytes: number; countByType: { pdf: number; web_page: number; text_file: number } };
};

function sourcesPath(knowledgeBase: SeededKnowledgeBase, query = ""): string {
  return `/api/workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${knowledgeBase.id}/sources${query}`;
}

/** A moment on a given day, so tests can choose the order of their sources. */
function day(number: number): Date {
  return new Date(Date.UTC(2030, 0, number));
}

describe("Source list", () => {
  let app: TestApp;
  let seed: SourcesSeed;

  beforeAll(async () => {
    app = await TestApp.start();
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

  function list(query = "", as: string = seed.userA, knowledgeBase: SeededKnowledgeBase = seed.knowledgeBaseA) {
    return app.request<SourcePage>("GET", sourcesPath(knowledgeBase, query), { as });
  }

  /** Two PDFs, one text file and two web pages, one per day, so the newest is the last web page. */
  async function insertMixed(): Promise<{ pdf1: string; pdf2: string; text: string; web1: string; web2: string }> {
    return {
      pdf1: (await insertFile(app, seed.knowledgeBaseA.id, "one.pdf", { sizeBytes: 1000, createdAt: day(1) })).id,
      text: (await insertFile(app, seed.knowledgeBaseA.id, "notes.txt", { type: "text_file", sizeBytes: 50, createdAt: day(2) })).id,
      web1: await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/1", day(3)),
      pdf2: (await insertFile(app, seed.knowledgeBaseA.id, "two.pdf", { sizeBytes: 2000, createdAt: day(4) })).id,
      web2: await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/2", day(5)),
    };
  }

  it("lists an empty knowledge base", async () => {
    const answer = await list();

    expect(answer.status).toBe(200);
    expect(answer.data).toEqual({
      sources: [],
      page: 1,
      pageSize: 20,
      total: 0,
      summary: { total: 0, totalSizeBytes: 0, countByType: { pdf: 0, web_page: 0, text_file: 0 } },
    });
  });

  it("lists the sources of the knowledge base, newest first", async () => {
    const ids = await insertMixed();
    await insertWebPage(app, seed.knowledgeBaseB.id, "https://example.com/of-b");

    const answer = await list();

    expect(answer.data.sources.map(source => source.id)).toEqual([ids.web2, ids.pdf2, ids.web1, ids.text, ids.pdf1]);
    expect(answer.data.total).toBe(5);
  });

  it("shows each source as it was saved", async () => {
    const file = await insertFile(app, seed.knowledgeBaseA.id, "one.pdf", { sizeBytes: 1000 });
    // Older than the file, which is saved now, so it comes second.
    const web = await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/1", new Date("2020-01-01T00:00:00Z"));

    const answer = await list();

    expect(answer.data.sources).toEqual([
      expect.objectContaining({
        id: file.id,
        knowledgeBaseId: seed.knowledgeBaseA.id,
        type: "pdf",
        name: "one.pdf",
        url: null,
        sizeBytes: 1000,
        contentType: "application/pdf",
        status: "stored",
      }),
      expect.objectContaining({ id: web, type: "web_page", url: "https://example.com/1", sizeBytes: null, contentType: null }),
    ]);
  });

  it("keeps a steady order for sources saved at the same moment", async () => {
    const ids = [];
    for (let index = 0; index < 4; index++) ids.push(await insertWebPage(app, seed.knowledgeBaseA.id, `https://example.com/${index}`, day(1)));

    const first = await list("?pageSize=2");
    const second = await list("?page=2&pageSize=2");

    // The id breaks ties, so every source is on exactly one page.
    const listed = [...first.data.sources, ...second.data.sources].map(source => source.id);
    expect(listed).toEqual([...ids].sort().reverse());
  });

  it("lists the sources in pages, with the total of the whole knowledge base", async () => {
    const ids = await insertMixed();

    const second = await list("?page=2&pageSize=2");
    const last = await list("?page=3&pageSize=2");
    const afterLast = await list("?page=4&pageSize=2");

    expect(second.data).toMatchObject({ page: 2, pageSize: 2, total: 5 });
    expect(second.data.sources.map(source => source.id)).toEqual([ids.web1, ids.text]);
    expect(last.data.sources.map(source => source.id)).toEqual([ids.pdf1]);
    // A page after the last one is empty, not an error.
    expect(afterLast.status).toBe(200);
    expect(afterLast.data).toMatchObject({ sources: [], total: 5 });
  });

  it.each([
    ["pdf", ["pdf2", "pdf1"]],
    ["web_page", ["web2", "web1"]],
    ["text_file", ["text"]],
  ] as const)("lists only the sources of type %s, with the total of that type", async (type, expected) => {
    const ids = await insertMixed();

    const answer = await list(`?type=${type}`);

    expect(answer.data.sources.map(source => source.id)).toEqual(expected.map(name => ids[name]));
    expect(answer.data.total).toBe(expected.length);
  });

  it("filters and pages together", async () => {
    const ids = await insertMixed();

    const answer = await list("?type=pdf&page=2&pageSize=1");

    expect(answer.data.sources.map(source => source.id)).toEqual([ids.pdf1]);
    expect(answer.data.total).toBe(2);
  });

  it("counts the whole knowledge base in the summary, whatever page or type is shown", async () => {
    await insertMixed();

    const all = await list();
    const filtered = await list("?type=web_page&page=9&pageSize=1");

    const summary = { total: 5, totalSizeBytes: 3050, countByType: { pdf: 2, web_page: 2, text_file: 1 } };
    expect(all.data.summary).toEqual(summary);
    expect(filtered.data.summary).toEqual(summary);
  });

  it.each([
    ["a type that does not exist", "?type=image"],
    ["a page of 0", "?page=0"],
    ["a page size of 0", "?pageSize=0"],
    ["a page size of 101", "?pageSize=101"],
  ])("refuses a list with %s", async (_case, query) => {
    const answer = await list(query);

    expect(answer.status).toBe(400);
  });

  describe("privacy", () => {
    it("refuses the list without login", async () => {
      const answer = await app.request("GET", sourcesPath(seed.knowledgeBaseA));

      expect(answer.status).toBe(401);
    });

    it("hides the sources of another user's knowledge base", async () => {
      await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/");

      const answer = await list("", seed.userB);

      expect(answer.status).toBe(404);
      expect(answer.data).toBeUndefined();
    });

    it("does not show a knowledge base through another workspace", async () => {
      const otherOfA = await insertKnowledgeBase(app, seed.userA);

      // Workspace of one knowledge base, id of another.
      const answer = await list("", seed.userA, { workspaceId: otherOfA.workspaceId, id: seed.knowledgeBaseA.id });

      expect(answer.status).toBe(404);
    });
  });
});
