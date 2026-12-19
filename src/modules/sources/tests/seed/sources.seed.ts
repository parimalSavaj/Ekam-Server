import { randomUUID } from "node:crypto";
import type { TestApp } from "../../../../../tests/setup/test-app.js";

export type SeededKnowledgeBase = { workspaceId: string; id: string };

export type SourcesSeed = {
  /** The ids of two users who have nothing to do with each other. */
  userA: string;
  userB: string;
  /** Each user owns one workspace with one empty knowledge base. */
  knowledgeBaseA: SeededKnowledgeBase;
  knowledgeBaseB: SeededKnowledgeBase;
};

/** Saves a workspace with one empty knowledge base directly in the database. */
export async function insertKnowledgeBase(app: TestApp, ownerId: string): Promise<SeededKnowledgeBase> {
  const workspaceId = randomUUID();
  const id = randomUUID();
  await app.db.insert("INSERT INTO workspaces (id, owner_id, name) VALUES ($1, $2, $3)", [workspaceId, ownerId, "Workspace"]);
  await app.db.insert("INSERT INTO knowledge_bases (id, workspace_id, name) VALUES ($1, $2, $3)", [id, workspaceId, "Knowledge base"]);
  return { workspaceId, id };
}

/** Saves a web page source directly in the database, so a test can also choose how old it is. */
export async function insertWebPage(
  app: TestApp,
  knowledgeBaseId: string,
  url: string,
  createdAt: Date = new Date(),
): Promise<string> {
  const id = randomUUID();
  await app.db.insert(
    `INSERT INTO sources (id, knowledge_base_id, type, name, url, created_at, updated_at)
     VALUES ($1, $2, 'web_page', $3, $3, $4, $4)`,
    [id, knowledgeBaseId, url, createdAt],
  );
  return id;
}

/** Call it in beforeEach. Every call makes new ids, so tests never share data. */
export async function seedSources(app: TestApp): Promise<SourcesSeed> {
  const userA = await app.createUser();
  const userB = await app.createUser();
  return {
    userA,
    userB,
    knowledgeBaseA: await insertKnowledgeBase(app, userA),
    knowledgeBaseB: await insertKnowledgeBase(app, userB),
  };
}

/**
 * Call it in afterEach. The database deletes the workspaces, knowledge bases and source rows together
 * with the users. Web pages have no stored file; a test that stores files must delete them itself.
 */
export async function removeSourcesSeed(app: TestApp, seed: SourcesSeed): Promise<void> {
  await app.db.execute("DELETE FROM users WHERE id = ANY($1::uuid[])", [[seed.userA, seed.userB]]);
}
