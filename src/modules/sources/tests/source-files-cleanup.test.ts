import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import {
  insertFile,
  insertKnowledgeBase,
  insertWebPage,
  removeSourcesSeed,
  type SeededKnowledgeBase,
  seedSources,
  type SourcesSeed,
} from "./seed/sources.seed.js";

/** An address where nothing runs, so every request to it is refused at once. */
const NOTHING_RUNS_HERE = "http://127.0.0.1:1";

function knowledgeBasePath(knowledgeBase: SeededKnowledgeBase): string {
  return `/api/workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${knowledgeBase.id}`;
}

function sourcePath(knowledgeBase: SeededKnowledgeBase, sourceId: string): string {
  return `${knowledgeBasePath(knowledgeBase)}/sources/${sourceId}`;
}

describe("Stored files when something is deleted", () => {
  let app: TestApp;
  let appWithoutStorage: TestApp;
  let seed: SourcesSeed;

  beforeAll(async () => {
    app = await TestApp.start();
    appWithoutStorage = await TestApp.start({ storage: { endpoint: NOTHING_RUNS_HERE } });
  });

  afterAll(async () => {
    // Both apps share the database of this file, and closing an app closes it. So the first app is closed last.
    await appWithoutStorage?.close();
    await app?.close();
  });

  beforeEach(async () => {
    seed = await seedSources(app);
  });

  afterEach(async () => {
    if (seed) await removeSourcesSeed(app, seed);
  });

  async function sourceExists(id: string): Promise<boolean> {
    return (await app.db.selectOne("SELECT id FROM sources WHERE id = $1", [id])) !== null;
  }

  it("deletes the file of a deleted source, and only that file", async () => {
    const deleted = await insertFile(app, seed.knowledgeBaseA.id, "deleted.pdf");
    const kept = await insertFile(app, seed.knowledgeBaseA.id, "kept.pdf");

    const answer = await app.request("DELETE", sourcePath(seed.knowledgeBaseA, deleted.id), { as: seed.userA });

    expect(answer.status).toBe(200);
    expect(await sourceExists(deleted.id)).toBe(false);
    expect(await app.storage.exists(deleted.storageKey)).toBe(false);
    expect(await app.storage.exists(kept.storageKey)).toBe(true);
  });

  it("does not delete the file when another user tries to delete the source", async () => {
    const file = await insertFile(app, seed.knowledgeBaseA.id, "report.pdf");

    const answer = await app.request("DELETE", sourcePath(seed.knowledgeBaseA, file.id), { as: seed.userB });

    expect(answer.status).toBe(404);
    expect(await sourceExists(file.id)).toBe(true);
    expect(await app.storage.exists(file.storageKey)).toBe(true);
  });

  it("deletes all files of a deleted knowledge base, and keeps the files of others", async () => {
    const first = await insertFile(app, seed.knowledgeBaseA.id, "one.pdf");
    const second = await insertFile(app, seed.knowledgeBaseA.id, "two.txt", { type: "text_file" });
    await insertWebPage(app, seed.knowledgeBaseA.id, "https://example.com/");
    const otherOfA = await insertKnowledgeBase(app, seed.userA);
    const elsewhere = await insertFile(app, otherOfA.id, "elsewhere.pdf");

    const answer = await app.request("DELETE", knowledgeBasePath(seed.knowledgeBaseA), { as: seed.userA });

    expect(answer.status).toBe(200);
    expect(await app.storage.exists(first.storageKey)).toBe(false);
    expect(await app.storage.exists(second.storageKey)).toBe(false);
    expect(await app.storage.exists(elsewhere.storageKey)).toBe(true);
  });

  it("deletes all files of all knowledge bases of a deleted workspace", async () => {
    const first = await insertFile(app, seed.knowledgeBaseA.id, "one.pdf");
    // A second knowledge base in the same workspace.
    const secondKnowledgeBaseId = crypto.randomUUID();
    await app.db.insert("INSERT INTO knowledge_bases (id, workspace_id, name) VALUES ($1, $2, $3)", [
      secondKnowledgeBaseId,
      seed.knowledgeBaseA.workspaceId,
      "Second",
    ]);
    const second = await insertFile(app, secondKnowledgeBaseId, "two.pdf");
    const ofB = await insertFile(app, seed.knowledgeBaseB.id, "of-b.pdf");

    const answer = await app.request("DELETE", `/api/workspaces/${seed.knowledgeBaseA.workspaceId}`, { as: seed.userA });

    expect(answer.status).toBe(200);
    expect(await app.storage.exists(first.storageKey)).toBe(false);
    expect(await app.storage.exists(second.storageKey)).toBe(false);
    expect(await app.storage.exists(ofB.storageKey)).toBe(true);
  });

  // Known gap, see "Delete leftover files when storage was down" in REMINDER.md (root repository).
  // When the background job exists, these tests change: the file must be deleted once storage is back.
  describe("when storage is down", () => {
    it("still deletes the source, and leaves its file in storage", async () => {
      const file = await insertFile(app, seed.knowledgeBaseA.id, "report.pdf");

      const answer = await appWithoutStorage.request("DELETE", sourcePath(seed.knowledgeBaseA, file.id), { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(await sourceExists(file.id)).toBe(false);
      expect(await app.storage.exists(file.storageKey)).toBe(true);
    });

    it("still deletes the knowledge base, and leaves its files in storage", async () => {
      const file = await insertFile(app, seed.knowledgeBaseA.id, "report.pdf");

      const answer = await appWithoutStorage.request("DELETE", knowledgeBasePath(seed.knowledgeBaseA), { as: seed.userA });

      expect(answer.status).toBe(200);
      expect(await sourceExists(file.id)).toBe(false);
      expect(await app.storage.exists(file.storageKey)).toBe(true);
    });

    it("still deletes the workspace, and leaves its files in storage", async () => {
      const file = await insertFile(app, seed.knowledgeBaseA.id, "report.pdf");

      const answer = await appWithoutStorage.request("DELETE", `/api/workspaces/${seed.knowledgeBaseA.workspaceId}`, {
        as: seed.userA,
      });

      expect(answer.status).toBe(200);
      expect(await sourceExists(file.id)).toBe(false);
      expect(await app.storage.exists(file.storageKey)).toBe(true);
    });
  });
});
