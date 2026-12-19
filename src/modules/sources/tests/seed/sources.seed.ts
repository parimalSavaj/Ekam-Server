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

/**
 * Saves a file source directly in the database, and its file in storage where an added file is kept.
 * Returns the source id and the storage key.
 */
export async function insertFile(
  app: TestApp,
  knowledgeBaseId: string,
  name: string,
  options: { type?: "pdf" | "text_file"; sizeBytes?: number; createdAt?: Date } = {},
): Promise<{ id: string; storageKey: string }> {
  const id = randomUUID();
  const type = options.type ?? "pdf";
  const sizeBytes = options.sizeBytes ?? 100;
  const contentType = type === "pdf" ? "application/pdf" : "text/plain";
  const storageKey = `${permanentPrefix(knowledgeBaseId)}${id}`;
  await app.storage.put(storageKey, Buffer.alloc(sizeBytes, "a"), contentType);
  await app.db.insert(
    `INSERT INTO sources (id, knowledge_base_id, type, name, storage_key, size_bytes, content_type, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
    [id, knowledgeBaseId, type, name, storageKey, sizeBytes, contentType, options.createdAt ?? new Date()],
  );
  return { id, storageKey };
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
 * Call it in afterEach. Deletes the stored files of every knowledge base of both users (also ones a test made),
 * then the users. The database deletes their workspaces, knowledge bases and source rows together with them.
 */
export async function removeSourcesSeed(app: TestApp, seed: SourcesSeed): Promise<void> {
  const knowledgeBases = await app.db.select<{ id: string }>(
    `SELECT kb.id FROM knowledge_bases kb JOIN workspaces w ON w.id = kb.workspace_id WHERE w.owner_id = ANY($1::uuid[])`,
    [[seed.userA, seed.userB]],
  );
  await Promise.all(
    knowledgeBases.flatMap(({ id }) => [
      app.storage.deletePrefix(temporaryPrefix(id)),
      app.storage.deletePrefix(permanentPrefix(id)),
    ]),
  );
  await app.db.execute("DELETE FROM users WHERE id = ANY($1::uuid[])", [[seed.userA, seed.userB]]);
}

/** Where uploads of a knowledge base wait until they are confirmed. */
export function temporaryPrefix(knowledgeBaseId: string): string {
  return `tmp/${knowledgeBaseId}/`;
}

/** Where the files of the sources of a knowledge base are kept. */
export function permanentPrefix(knowledgeBaseId: string): string {
  return `knowledge-bases/${knowledgeBaseId}/sources/`;
}
