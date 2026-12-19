import { randomUUID } from "node:crypto";
import type { TestApp } from "../../../../../tests/setup/test-app.js";

export type SeededKnowledgeBase = { id: string; workspaceId: string; name: string; description: string | null };

export type KnowledgeBasesSeed = {
  /** The ids of two users who have nothing to do with each other. */
  userA: string;
  userB: string;
  /** Each user owns one workspace. */
  workspaceA: string;
  workspaceB: string;
  /** Each workspace holds one knowledge base. */
  knowledgeBaseA: SeededKnowledgeBase;
  knowledgeBaseB: SeededKnowledgeBase;
};

/** Saves a workspace directly in the database. */
export async function insertWorkspace(app: TestApp, ownerId: string, name: string): Promise<string> {
  const id = randomUUID();
  await app.db.insert("INSERT INTO workspaces (id, owner_id, name) VALUES ($1, $2, $3)", [id, ownerId, name]);
  return id;
}

/** Saves a knowledge base directly in the database, so a test can also choose how old it is. */
export async function insertKnowledgeBase(
  app: TestApp,
  workspaceId: string,
  name: string,
  options: { description?: string | null; createdAt?: Date } = {},
): Promise<SeededKnowledgeBase> {
  const id = randomUUID();
  const description = options.description ?? null;
  await app.db.insert(
    `INSERT INTO knowledge_bases (id, workspace_id, name, description, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [id, workspaceId, name, description, options.createdAt ?? new Date()],
  );
  return { id, workspaceId, name, description };
}

/** Call it in beforeEach. Every call makes new ids, so tests never share data. */
export async function seedKnowledgeBases(app: TestApp): Promise<KnowledgeBasesSeed> {
  const userA = await app.createUser();
  const userB = await app.createUser();
  const workspaceA = await insertWorkspace(app, userA, "Workspace of A");
  const workspaceB = await insertWorkspace(app, userB, "Workspace of B");
  return {
    userA,
    userB,
    workspaceA,
    workspaceB,
    knowledgeBaseA: await insertKnowledgeBase(app, workspaceA, "Knowledge base of A", { description: "About A" }),
    knowledgeBaseB: await insertKnowledgeBase(app, workspaceB, "Knowledge base of B"),
  };
}

/** Call it in afterEach. The database deletes the workspaces and knowledge bases together with the users. */
export async function removeKnowledgeBasesSeed(app: TestApp, seed: KnowledgeBasesSeed): Promise<void> {
  await app.db.execute("DELETE FROM users WHERE id = ANY($1::uuid[])", [[seed.userA, seed.userB]]);
}
