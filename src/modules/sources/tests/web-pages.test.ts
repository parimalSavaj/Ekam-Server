import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import { insertWebPage, removeSourcesSeed, type SeededKnowledgeBase, seedSources, type SourcesSeed } from "./seed/sources.seed.js";

type Source = {
  id: string;
  knowledgeBaseId: string;
  type: string;
  name: string;
  url: string | null;
  sizeBytes: number | null;
  contentType: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
};

/** Smaller than the real limit of 200, so the tests stay short. The rule is the same. */
const LIMIT = 3;

function webPages(knowledgeBase: SeededKnowledgeBase): string {
  return `/api/workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${knowledgeBase.id}/sources/web-pages`;
}

function source(knowledgeBase: SeededKnowledgeBase, sourceId: string): string {
  return `/api/workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${knowledgeBase.id}/sources/${sourceId}`;
}

describe("Web page sources", () => {
  let app: TestApp;
  let seed: SourcesSeed;

  beforeAll(async () => {
    app = await TestApp.start({ maxSourcesPerKnowledgeBase: LIMIT });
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

  /** The addresses saved in a knowledge base, oldest first. */
  async function savedUrls(knowledgeBaseId: string): Promise<string[]> {
    const rows = await app.db.select<{ url: string }>(
      "SELECT url FROM sources WHERE knowledge_base_id = $1 ORDER BY created_at, id",
      [knowledgeBaseId],
    );
    return rows.map(row => row.url);
  }

  function add(url: unknown, as: string = seed.userA, knowledgeBase: SeededKnowledgeBase = seed.knowledgeBaseA) {
    return app.request<Source>("POST", webPages(knowledgeBase), { as, body: { url } });
  }

  describe("normal work", () => {
    it("adds a web page and only stores its address", async () => {
      const answer = await add("  https://example.com/guide?lang=en  ");

      expect(answer.status).toBe(201);
      expect(answer.data).toMatchObject({
        knowledgeBaseId: seed.knowledgeBaseA.id,
        type: "web_page",
        name: "https://example.com/guide?lang=en",
        url: "https://example.com/guide?lang=en",
        sizeBytes: null,
        contentType: null,
        status: "stored",
      });
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual(["https://example.com/guide?lang=en"]);
    });

    it("saves the same page always the same way", async () => {
      const answer = await add("HTTPS://Example.COM");

      expect(answer.status).toBe(201);
      // The scheme and the name are written in small letters, and a missing path becomes "/".
      expect(answer.data.url).toBe("https://example.com/");
    });

    it("accepts http as well as https", async () => {
      const answer = await add("http://example.com/plain");

      expect(answer.status).toBe(201);
    });

    it("accepts an address of 2048 characters", async () => {
      const url = `https://example.com/${"a".repeat(2048 - "https://example.com/".length)}`;

      const answer = await add(url);

      expect(answer.status).toBe(201);
    });

    it("deletes a web page", async () => {
      const id = await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/");

      const answer = await app.request("DELETE", source(seed.knowledgeBaseA, id), { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual([]);
      expect((await app.request("DELETE", source(seed.knowledgeBaseA, id), { as: seed.userA })).status).toBe(404);
    });

    it("deletes the web pages of a knowledge base together with it", async () => {
      await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/");

      const answer = await app.request(
        "DELETE",
        `/api/workspaces/${seed.knowledgeBaseA.workspaceId}/knowledge-bases/${seed.knowledgeBaseA.id}`,
        { as: seed.userA },
      );

      expect(answer.status).toBe(200);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual([]);
    });
  });

  describe("addresses", () => {
    it.each([
      ["an empty address", ""],
      ["an address that is not text", 42],
      ["no address", undefined],
      ["an address without a scheme", "example.com"],
      ["an ftp address", "ftp://example.com/file"],
      ["a file address", "file:///etc/passwd"],
      ["a javascript address", "javascript:alert(1)"],
      ["an address with a user name", "https://user@example.com/"],
      ["an address with a user name and password", "https://user:secret@example.com/"],
      ["an address of 2049 characters", `https://example.com/${"a".repeat(2049 - "https://example.com/".length)}`],
      // 360 characters as typed, but each "é" becomes "%C3%A9" once the address is normalized: 2060 characters.
      ["an address that is too long once normalized", `https://example.com/${"é".repeat(340)}`],
    ])("refuses %s", async (_case, url) => {
      const answer = await add(url);

      expect(answer.status).toBe(400);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual([]);
    });

    it.each([
      ["localhost", "http://localhost:3000/"],
      ["a name under localhost", "http://app.localhost/"],
      ["a name without a dot", "http://intranet/"],
      ["a local network name", "http://printer.local/"],
      ["an internal name", "http://db.internal/"],
      ["this machine", "http://127.0.0.1/"],
      ["this machine written as one number", "http://2130706433/"],
      ["this machine written in hex", "http://0x7f.1/"],
      ["a private network (10.x)", "http://10.0.0.5/"],
      ["a private network (172.16.x)", "http://172.16.0.1/"],
      ["a private network (192.168.x)", "http://192.168.1.1/"],
      ["the cloud secrets address", "http://169.254.169.254/latest/meta-data/"],
      ["no address at all (0.0.0.0)", "http://0.0.0.0/"],
      ["this machine in IPv6", "http://[::1]/"],
      ["a private IPv6 network", "http://[fd00::1]/"],
      ["a link-local IPv6 address", "http://[fe80::1]/"],
      ["IPv4 of this machine wrapped in IPv6", "http://[::ffff:127.0.0.1]/"],
      ["localhost with a dot at the end", "http://localhost./"],
    ])("refuses %s, because it is not a public page", async (_case, url) => {
      const answer = await add(url);

      expect(answer.status).toBe(400);
      expect(answer.message).toContain("private network");
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual([]);
    });

    it.each([
      ["a public IPv4 address", "http://93.184.216.34/"],
      ["a public IPv6 address", "http://[2606:4700::1111]/"],
    ])("accepts %s", async (_case, url) => {
      const answer = await add(url);

      expect(answer.status).toBe(201);
    });
  });

  describe("the same page twice", () => {
    it("refuses a page that is already in the knowledge base", async () => {
      await add("https://example.com/guide");

      const answer = await add("https://example.com/guide");

      expect(answer.status).toBe(409);
      expect(answer.message).toContain("already");
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual(["https://example.com/guide"]);
    });

    it("treats a #section as the same page", async () => {
      await add("https://example.com/guide#install");

      const answer = await add("https://example.com/guide#usage");

      expect(answer.status).toBe(409);
    });

    it("treats the same page written differently as the same page", async () => {
      await add("https://example.com");

      const answer = await add("HTTPS://EXAMPLE.com/");

      expect(answer.status).toBe(409);
    });

    it("keeps #/ and #! addresses apart, because some sites use them for different pages", async () => {
      expect((await add("https://example.com/#/settings")).status).toBe(201);
      expect((await add("https://example.com/#/profile")).status).toBe(201);
      expect((await add("https://example.com/#!home")).status).toBe(201);
    });

    it("treats another query as another page", async () => {
      await add("https://example.com/search?q=a");

      const answer = await add("https://example.com/search?q=b");

      expect(answer.status).toBe(201);
    });

    it("allows the same page in another knowledge base", async () => {
      await add("https://example.com/guide");

      const answer = await add("https://example.com/guide", seed.userB, seed.knowledgeBaseB);

      expect(answer.status).toBe(201);
    });

    it("saves the page once when it is added many times at the same moment", async () => {
      const answers = await Promise.all(Array.from({ length: 10 }, () => add("https://example.com/race")));

      expect(answers.filter(answer => answer.status === 201)).toHaveLength(1);
      expect(answers.filter(answer => answer.status === 409)).toHaveLength(9);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual(["https://example.com/race"]);
    });

    it("can add a page again after it was deleted", async () => {
      const first = await add("https://example.com/guide");
      await app.request("DELETE", source(seed.knowledgeBaseA, first.data.id), { as: seed.userA });

      const answer = await add("https://example.com/guide");

      expect(answer.status).toBe(201);
    });
  });

  describe("privacy", () => {
    it("refuses every request without login", async () => {
      const id = await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/");

      const answers = await Promise.all([
        app.request("POST", webPages(seed.knowledgeBaseA), { body: { url: "https://example.com/other" } }),
        app.request("DELETE", source(seed.knowledgeBaseA, id)),
      ]);

      expect(answers.map(answer => answer.status)).toEqual([401, 401]);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual(["https://example.com/"]);
    });

    it("does not let another user add a web page to a knowledge base", async () => {
      const answer = await add("https://example.com/", seed.userB);

      expect(answer.status).toBe(404);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual([]);
    });

    it("does not let another user delete a web page", async () => {
      const id = await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/");

      const answer = await app.request("DELETE", source(seed.knowledgeBaseA, id), { as: seed.userB });

      expect(answer.status).toBe(404);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual(["https://example.com/"]);
    });

    it("does not let another user delete a web page through their own knowledge base", async () => {
      const id = await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/");

      // The knowledge base in the address belongs to B, but the source belongs to A.
      const answer = await app.request("DELETE", source(seed.knowledgeBaseB, id), { as: seed.userB });

      expect(answer.status).toBe(404);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toEqual(["https://example.com/"]);
    });

    it("refuses ids that are not valid", async () => {
      const badKnowledgeBase = await add("https://example.com/", seed.userA, { ...seed.knowledgeBaseA, id: "not-an-id" });
      const badSource = await app.request("DELETE", source(seed.knowledgeBaseA, "not-an-id"), { as: seed.userA });

      expect(badKnowledgeBase.status).toBe(400);
      expect(badSource.status).toBe(400);
    });
  });

  describe("limit", () => {
    async function fillToLimit(): Promise<void> {
      for (let index = 1; index <= LIMIT; index++) {
        await insertWebPage(app, seed.knowledgeBaseA.id, `https://example.com/page-${index}`);
      }
    }

    it("refuses one web page more than the limit", async () => {
      await fillToLimit();

      const answer = await add("https://example.com/one-too-many");

      expect(answer.status).toBe(409);
      expect(answer.message).toContain(String(LIMIT));
      expect(await savedUrls(seed.knowledgeBaseA.id)).toHaveLength(LIMIT);
    });

    it("holds when many requests arrive at the same moment", async () => {
      const answers = await Promise.all(
        Array.from({ length: 10 }, (_, index) => add(`https://example.com/page-${index}`)),
      );

      expect(answers.filter(answer => answer.status === 201)).toHaveLength(LIMIT);
      expect(answers.filter(answer => answer.status === 409)).toHaveLength(10 - LIMIT);
      expect(await savedUrls(seed.knowledgeBaseA.id)).toHaveLength(LIMIT);
    });

    it("has room again after a web page is deleted", async () => {
      await fillToLimit();
      const [first] = await app.db.select<{ id: string }>("SELECT id FROM sources WHERE knowledge_base_id = $1 LIMIT 1", [
        seed.knowledgeBaseA.id,
      ]);
      await app.request("DELETE", source(seed.knowledgeBaseA, first!.id), { as: seed.userA });

      const answer = await add("https://example.com/fits-again");

      expect(answer.status).toBe(201);
    });

    it("counts each knowledge base separately", async () => {
      await fillToLimit();

      const answer = await add("https://example.com/", seed.userB, seed.knowledgeBaseB);

      expect(answer.status).toBe(201);
    });
  });
});
