import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import { insertWorkspace, removeWorkspacesSeed, seedWorkspaces, type WorkspacesSeed } from "./seed/workspaces.seed.js";

type Workspace = { id: string; name: string; createdAt: string; updatedAt: string };

const WORKSPACES = "/api/workspaces";
/** Smaller than the real limit of 15, so the tests stay short. The rule is the same. */
const LIMIT = 3;

describe("Workspaces", () => {
  let app: TestApp;
  let seed: WorkspacesSeed;

  beforeAll(async () => {
    app = await TestApp.start({ maxWorkspacesPerUser: LIMIT });
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    seed = await seedWorkspaces(app);
  });

  afterEach(async () => {
    if (seed) await removeWorkspacesSeed(app, seed);
  });

  /** The name saved in the database, or null when the workspace does not exist. */
  async function savedName(id: string): Promise<string | null> {
    const row = await app.db.selectOne<{ name: string }>("SELECT name FROM workspaces WHERE id = $1", [id]);
    return row?.name ?? null;
  }

  async function countOwnedBy(userId: string): Promise<number> {
    const rows = await app.db.select("SELECT id FROM workspaces WHERE owner_id = $1", [userId]);
    return rows.length;
  }

  async function fillToLimit(userId: string): Promise<void> {
    for (let owned = await countOwnedBy(userId); owned < LIMIT; owned++) {
      await insertWorkspace(app, userId, `Workspace ${owned + 1}`);
    }
  }

  describe("normal work", () => {
    it("creates a workspace", async () => {
      const answer = await app.request<Workspace>("POST", WORKSPACES, { as: seed.userA, body: { name: "  Finance  " } });

      expect(answer.status).toBe(201);
      // Spaces around the name are removed.
      expect(answer.data.name).toBe("Finance");
      expect(await savedName(answer.data.id)).toBe("Finance");
    });

    it("lists only the user's own workspaces, oldest first", async () => {
      const older = await insertWorkspace(app, seed.userA, "Older", new Date("2020-01-01T00:00:00Z"));

      const answer = await app.request<{ workspaces: Workspace[] }>("GET", WORKSPACES, { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(answer.data.workspaces.map(workspace => workspace.id)).toEqual([older.id, seed.workspaceA.id]);
    });

    it("opens a workspace", async () => {
      const answer = await app.request<Workspace>("GET", `${WORKSPACES}/${seed.workspaceA.id}`, { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(answer.data).toMatchObject(seed.workspaceA);
    });

    it("renames a workspace", async () => {
      const answer = await app.request<Workspace>("PATCH", `${WORKSPACES}/${seed.workspaceA.id}`, {
        as: seed.userA,
        body: { name: "New name" },
      });

      expect(answer.status).toBe(200);
      expect(answer.data.name).toBe("New name");
      expect(await savedName(seed.workspaceA.id)).toBe("New name");
    });

    it("deletes a workspace", async () => {
      const path = `${WORKSPACES}/${seed.workspaceA.id}`;

      const answer = await app.request("DELETE", path, { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(await savedName(seed.workspaceA.id)).toBeNull();
      expect((await app.request("GET", path, { as: seed.userA })).status).toBe(404);
    });
  });

  describe("names", () => {
    it("accepts a name of 100 characters", async () => {
      const answer = await app.request("POST", WORKSPACES, { as: seed.userA, body: { name: "a".repeat(100) } });

      expect(answer.status).toBe(201);
    });

    it.each([
      ["an empty name", ""],
      ["a name with only spaces", "   "],
      ["a name of 101 characters", "a".repeat(101)],
    ])("refuses %s", async (_case, name) => {
      const created = await app.request("POST", WORKSPACES, { as: seed.userA, body: { name } });
      const renamed = await app.request("PATCH", `${WORKSPACES}/${seed.workspaceA.id}`, { as: seed.userA, body: { name } });

      expect(created.status).toBe(400);
      expect(renamed.status).toBe(400);
      expect(await countOwnedBy(seed.userA)).toBe(1);
      expect(await savedName(seed.workspaceA.id)).toBe(seed.workspaceA.name);
    });
  });

  describe("privacy", () => {
    it("refuses every request without login", async () => {
      const path = `${WORKSPACES}/${seed.workspaceA.id}`;

      const answers = await Promise.all([
        app.request("GET", WORKSPACES),
        app.request("POST", WORKSPACES, { body: { name: "No login" } }),
        app.request("GET", path),
        app.request("PATCH", path, { body: { name: "No login" } }),
        app.request("DELETE", path),
      ]);

      expect(answers.map(answer => answer.status)).toEqual([401, 401, 401, 401, 401]);
      expect(await savedName(seed.workspaceA.id)).toBe(seed.workspaceA.name);
    });

    it("hides a workspace from another user", async () => {
      const answer = await app.request("GET", `${WORKSPACES}/${seed.workspaceA.id}`, { as: seed.userB });

      expect(answer.status).toBe(404);
      expect(answer.data).toBeUndefined();
    });

    it("does not let another user rename a workspace", async () => {
      const answer = await app.request("PATCH", `${WORKSPACES}/${seed.workspaceA.id}`, {
        as: seed.userB,
        body: { name: "Taken over" },
      });

      expect(answer.status).toBe(404);
      expect(await savedName(seed.workspaceA.id)).toBe(seed.workspaceA.name);
    });

    it("does not let another user delete a workspace", async () => {
      const answer = await app.request("DELETE", `${WORKSPACES}/${seed.workspaceA.id}`, { as: seed.userB });

      expect(answer.status).toBe(404);
      expect(await savedName(seed.workspaceA.id)).toBe(seed.workspaceA.name);
    });
  });

  describe("limit", () => {
    it("refuses one workspace more than the limit", async () => {
      await fillToLimit(seed.userA);

      const answer = await app.request("POST", WORKSPACES, { as: seed.userA, body: { name: "One too many" } });

      expect(answer.status).toBe(409);
      expect(answer.message).toContain(String(LIMIT));
      expect(await countOwnedBy(seed.userA)).toBe(LIMIT);
    });

    it("holds when many requests arrive at the same moment", async () => {
      const answers = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          app.request("POST", WORKSPACES, { as: seed.userA, body: { name: `Workspace ${index}` } })),
      );

      // The seed already saved one, so there is room for LIMIT - 1 more.
      expect(answers.filter(answer => answer.status === 201)).toHaveLength(LIMIT - 1);
      expect(answers.filter(answer => answer.status === 409)).toHaveLength(10 - (LIMIT - 1));
      expect(await countOwnedBy(seed.userA)).toBe(LIMIT);
    });

    it("has room again after a workspace is deleted", async () => {
      await fillToLimit(seed.userA);
      await app.request("DELETE", `${WORKSPACES}/${seed.workspaceA.id}`, { as: seed.userA });

      const answer = await app.request("POST", WORKSPACES, { as: seed.userA, body: { name: "Fits again" } });

      expect(answer.status).toBe(201);
    });

    it("counts each user separately", async () => {
      await fillToLimit(seed.userA);

      const answer = await app.request("POST", WORKSPACES, { as: seed.userB, body: { name: "B has room" } });

      expect(answer.status).toBe(201);
    });
  });
});
