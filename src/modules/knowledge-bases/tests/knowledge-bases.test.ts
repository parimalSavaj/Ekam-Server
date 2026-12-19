import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import {
  insertKnowledgeBase,
  insertWorkspace,
  type KnowledgeBasesSeed,
  removeKnowledgeBasesSeed,
  seedKnowledgeBases,
} from "./seed/knowledge-bases.seed.js";

type KnowledgeBase = {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

type KnowledgeBasePage = { knowledgeBases: KnowledgeBase[]; page: number; pageSize: number; total: number };

/** Smaller than the real limit of 50, so the tests stay short. The rule is the same. */
const LIMIT = 3;

/** The address of the knowledge bases of a workspace, or of one knowledge base in it. */
function path(workspaceId: string, knowledgeBaseId?: string): string {
  const base = `/api/workspaces/${workspaceId}/knowledge-bases`;
  return knowledgeBaseId === undefined ? base : `${base}/${knowledgeBaseId}`;
}

describe("Knowledge bases", () => {
  let app: TestApp;
  let seed: KnowledgeBasesSeed;

  beforeAll(async () => {
    app = await TestApp.start({ maxKnowledgeBasesPerWorkspace: LIMIT });
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    seed = await seedKnowledgeBases(app);
  });

  afterEach(async () => {
    if (seed) await removeKnowledgeBasesSeed(app, seed);
  });

  /** What is saved in the database, or null when the knowledge base does not exist. */
  async function saved(id: string): Promise<{ name: string; description: string | null } | null> {
    return app.db.selectOne<{ name: string; description: string | null }>(
      "SELECT name, description FROM knowledge_bases WHERE id = $1",
      [id],
    );
  }

  async function countIn(workspaceId: string): Promise<number> {
    const rows = await app.db.select("SELECT id FROM knowledge_bases WHERE workspace_id = $1", [workspaceId]);
    return rows.length;
  }

  async function fillToLimit(workspaceId: string): Promise<void> {
    for (let count = await countIn(workspaceId); count < LIMIT; count++) {
      await insertKnowledgeBase(app, workspaceId, `Knowledge base ${count + 1}`);
    }
  }

  describe("normal work", () => {
    it("creates a knowledge base", async () => {
      const answer = await app.request<KnowledgeBase>("POST", path(seed.workspaceA), {
        as: seed.userA,
        body: { name: "  Handbook  ", description: "  Company rules  " },
      });

      expect(answer.status).toBe(201);
      // Spaces around the name and the description are removed.
      expect(answer.data).toMatchObject({ workspaceId: seed.workspaceA, name: "Handbook", description: "Company rules" });
      expect(await saved(answer.data.id)).toEqual({ name: "Handbook", description: "Company rules" });
    });

    it.each([
      ["without a description", {}],
      ["with an empty description", { description: "   " }],
      ["with no description", { description: null }],
    ])("creates a knowledge base %s", async (_case, extra) => {
      const answer = await app.request<KnowledgeBase>("POST", path(seed.workspaceA), {
        as: seed.userA,
        body: { name: "No description", ...extra },
      });

      expect(answer.status).toBe(201);
      expect(answer.data.description).toBeNull();
      expect((await saved(answer.data.id))?.description).toBeNull();
    });

    it("lists the knowledge bases of the workspace, oldest first", async () => {
      const older = await insertKnowledgeBase(app, seed.workspaceA, "Older", { createdAt: new Date("2020-01-01T00:00:00Z") });

      const answer = await app.request<KnowledgeBasePage>("GET", path(seed.workspaceA), { as: seed.userA });

      expect(answer.status).toBe(200);
      // The knowledge base in the workspace of B is not in the list.
      expect(answer.data.knowledgeBases.map(knowledgeBase => knowledgeBase.id)).toEqual([older.id, seed.knowledgeBaseA.id]);
      expect(answer.data).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    });

    it("lists the knowledge bases in pages, with the total of the whole workspace", async () => {
      const ids = [seed.knowledgeBaseA.id];
      for (let day = 1; day <= 4; day++) {
        const createdAt = new Date(Date.UTC(2030, 0, day));
        ids.push((await insertKnowledgeBase(app, seed.workspaceA, `Day ${day}`, { createdAt })).id);
      }

      const second = await app.request<KnowledgeBasePage>("GET", `${path(seed.workspaceA)}?page=2&pageSize=2`, { as: seed.userA });
      const last = await app.request<KnowledgeBasePage>("GET", `${path(seed.workspaceA)}?page=3&pageSize=2`, { as: seed.userA });
      const afterLast = await app.request<KnowledgeBasePage>("GET", `${path(seed.workspaceA)}?page=4&pageSize=2`, { as: seed.userA });

      // The seeded one is the oldest, then the four days in order.
      expect(second.data).toMatchObject({ page: 2, pageSize: 2, total: 5 });
      expect(second.data.knowledgeBases.map(knowledgeBase => knowledgeBase.id)).toEqual(ids.slice(2, 4));
      expect(last.data.knowledgeBases.map(knowledgeBase => knowledgeBase.id)).toEqual(ids.slice(4));
      // A page after the last one is empty, not an error.
      expect(afterLast.status).toBe(200);
      expect(afterLast.data).toMatchObject({ knowledgeBases: [], total: 5 });
    });

    it("opens a knowledge base", async () => {
      const answer = await app.request<KnowledgeBase>("GET", path(seed.workspaceA, seed.knowledgeBaseA.id), { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(answer.data).toMatchObject(seed.knowledgeBaseA);
    });

    it("renames a knowledge base and keeps its description", async () => {
      const answer = await app.request<KnowledgeBase>("PATCH", path(seed.workspaceA, seed.knowledgeBaseA.id), {
        as: seed.userA,
        body: { name: "New name" },
      });

      expect(answer.status).toBe(200);
      expect(answer.data).toMatchObject({ name: "New name", description: "About A" });
      expect(await saved(seed.knowledgeBaseA.id)).toEqual({ name: "New name", description: "About A" });
    });

    it("removes the description and keeps the name", async () => {
      const answer = await app.request<KnowledgeBase>("PATCH", path(seed.workspaceA, seed.knowledgeBaseA.id), {
        as: seed.userA,
        body: { description: "" },
      });

      expect(answer.status).toBe(200);
      expect(await saved(seed.knowledgeBaseA.id)).toEqual({ name: seed.knowledgeBaseA.name, description: null });
    });

    it("deletes a knowledge base", async () => {
      const answer = await app.request("DELETE", path(seed.workspaceA, seed.knowledgeBaseA.id), { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(await saved(seed.knowledgeBaseA.id)).toBeNull();
      expect((await app.request("GET", path(seed.workspaceA, seed.knowledgeBaseA.id), { as: seed.userA })).status).toBe(404);
    });

    it("deletes the knowledge bases of a workspace together with it", async () => {
      const answer = await app.request("DELETE", `/api/workspaces/${seed.workspaceA}`, { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(await saved(seed.knowledgeBaseA.id)).toBeNull();
      // Another workspace keeps its knowledge bases.
      expect(await saved(seed.knowledgeBaseB.id)).not.toBeNull();
    });
  });

  describe("checks", () => {
    it("accepts a name of 100 characters and a description of 500", async () => {
      const answer = await app.request("POST", path(seed.workspaceA), {
        as: seed.userA,
        body: { name: "a".repeat(100), description: "d".repeat(500) },
      });

      expect(answer.status).toBe(201);
    });

    it.each([
      ["an empty name", { name: "" }],
      ["a name with only spaces", { name: "   " }],
      ["a name of 101 characters", { name: "a".repeat(101) }],
      ["a description of 501 characters", { name: "Fine", description: "d".repeat(501) }],
      ["a description that is not text", { name: "Fine", description: 42 }],
    ])("refuses %s", async (_case, body) => {
      const created = await app.request("POST", path(seed.workspaceA), { as: seed.userA, body });
      const updated = await app.request("PATCH", path(seed.workspaceA, seed.knowledgeBaseA.id), { as: seed.userA, body });

      expect(created.status).toBe(400);
      expect(updated.status).toBe(400);
      expect(await countIn(seed.workspaceA)).toBe(1);
      expect(await saved(seed.knowledgeBaseA.id)).toEqual({
        name: seed.knowledgeBaseA.name,
        description: seed.knowledgeBaseA.description,
      });
    });

    it("refuses a change without a name or a description", async () => {
      const answer = await app.request("PATCH", path(seed.workspaceA, seed.knowledgeBaseA.id), { as: seed.userA, body: {} });

      expect(answer.status).toBe(400);
    });

    it.each([
      ["a page of 0", "page=0"],
      ["a page that is not a number", "page=two"],
      ["a page size of 0", "pageSize=0"],
      ["a page size of 101", "pageSize=101"],
    ])("refuses a list with %s", async (_case, query) => {
      const answer = await app.request("GET", `${path(seed.workspaceA)}?${query}`, { as: seed.userA });

      expect(answer.status).toBe(400);
    });

    it("refuses ids that are not valid", async () => {
      const badWorkspace = await app.request("GET", path("not-an-id"), { as: seed.userA });
      const badKnowledgeBase = await app.request("GET", path(seed.workspaceA, "not-an-id"), { as: seed.userA });

      expect(badWorkspace.status).toBe(400);
      expect(badKnowledgeBase.status).toBe(400);
    });
  });

  describe("privacy", () => {
    it("refuses every request without login", async () => {
      const one = path(seed.workspaceA, seed.knowledgeBaseA.id);

      const answers = await Promise.all([
        app.request("GET", path(seed.workspaceA)),
        app.request("POST", path(seed.workspaceA), { body: { name: "No login" } }),
        app.request("GET", one),
        app.request("PATCH", one, { body: { name: "No login" } }),
        app.request("DELETE", one),
      ]);

      expect(answers.map(answer => answer.status)).toEqual([401, 401, 401, 401, 401]);
      expect(await countIn(seed.workspaceA)).toBe(1);
      expect((await saved(seed.knowledgeBaseA.id))?.name).toBe(seed.knowledgeBaseA.name);
    });

    it("hides the knowledge bases of another user's workspace", async () => {
      const list = await app.request("GET", path(seed.workspaceA), { as: seed.userB });
      const one = await app.request("GET", path(seed.workspaceA, seed.knowledgeBaseA.id), { as: seed.userB });

      expect(list.status).toBe(404);
      expect(list.data).toBeUndefined();
      expect(one.status).toBe(404);
      expect(one.data).toBeUndefined();
    });

    it("does not let another user add a knowledge base to a workspace", async () => {
      const answer = await app.request("POST", path(seed.workspaceA), { as: seed.userB, body: { name: "Intruder" } });

      expect(answer.status).toBe(404);
      expect(await countIn(seed.workspaceA)).toBe(1);
    });

    it("does not let another user change or delete a knowledge base", async () => {
      const one = path(seed.workspaceA, seed.knowledgeBaseA.id);

      const updated = await app.request("PATCH", one, { as: seed.userB, body: { name: "Taken over" } });
      const deleted = await app.request("DELETE", one, { as: seed.userB });

      expect(updated.status).toBe(404);
      expect(deleted.status).toBe(404);
      expect((await saved(seed.knowledgeBaseA.id))?.name).toBe(seed.knowledgeBaseA.name);
    });

    it("does not let another user reach a knowledge base through their own workspace", async () => {
      // The workspace in the address belongs to B, but the knowledge base belongs to A.
      const one = path(seed.workspaceB, seed.knowledgeBaseA.id);

      const answers = await Promise.all([
        app.request("GET", one, { as: seed.userB }),
        app.request("PATCH", one, { as: seed.userB, body: { name: "Taken over" } }),
        app.request("DELETE", one, { as: seed.userB }),
      ]);

      expect(answers.map(answer => answer.status)).toEqual([404, 404, 404]);
      expect((await saved(seed.knowledgeBaseA.id))?.name).toBe(seed.knowledgeBaseA.name);
    });

    it("finds a knowledge base only in its own workspace, also for its owner", async () => {
      const otherWorkspace = await insertWorkspace(app, seed.userA, "Second workspace of A");

      const answer = await app.request("GET", path(otherWorkspace, seed.knowledgeBaseA.id), { as: seed.userA });

      expect(answer.status).toBe(404);
    });
  });

  describe("limit", () => {
    it("refuses one knowledge base more than the limit", async () => {
      await fillToLimit(seed.workspaceA);

      const answer = await app.request("POST", path(seed.workspaceA), { as: seed.userA, body: { name: "One too many" } });

      expect(answer.status).toBe(409);
      expect(answer.message).toContain(String(LIMIT));
      expect(await countIn(seed.workspaceA)).toBe(LIMIT);
    });

    it("holds when many requests arrive at the same moment", async () => {
      const answers = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          app.request("POST", path(seed.workspaceA), { as: seed.userA, body: { name: `Knowledge base ${index}` } })),
      );

      // The seed already saved one, so there is room for LIMIT - 1 more.
      expect(answers.filter(answer => answer.status === 201)).toHaveLength(LIMIT - 1);
      expect(answers.filter(answer => answer.status === 409)).toHaveLength(10 - (LIMIT - 1));
      expect(await countIn(seed.workspaceA)).toBe(LIMIT);
    });

    it("has room again after a knowledge base is deleted", async () => {
      await fillToLimit(seed.workspaceA);
      await app.request("DELETE", path(seed.workspaceA, seed.knowledgeBaseA.id), { as: seed.userA });

      const answer = await app.request("POST", path(seed.workspaceA), { as: seed.userA, body: { name: "Fits again" } });

      expect(answer.status).toBe(201);
    });

    it("counts each workspace separately", async () => {
      await fillToLimit(seed.workspaceA);
      const otherWorkspace = await insertWorkspace(app, seed.userA, "Second workspace of A");

      const answer = await app.request("POST", path(otherWorkspace), { as: seed.userA, body: { name: "Has room" } });

      expect(answer.status).toBe(201);
    });
  });
});
