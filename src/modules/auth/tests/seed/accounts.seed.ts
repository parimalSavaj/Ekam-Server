import { randomUUID } from "node:crypto";
import type { TestApp } from "../../../../../tests/setup/test-app.js";

export type AccountsSeed = {
  /** The account that is deleted in the tests. */
  userA: string;
  /** Another account, which must keep everything. */
  userB: string;
  /** Two workspaces of A with one knowledge base each, so files in several places are covered. */
  knowledgeBasesOfA: string[];
  knowledgeBaseOfB: string;
  /** The storage keys of the files of each user. */
  filesOfA: string[];
  filesOfB: string[];
};

/** Saves a workspace with one knowledge base, and returns the id of the knowledge base. */
async function insertKnowledgeBase(app: TestApp, ownerId: string): Promise<string> {
  const workspaceId = randomUUID();
  const knowledgeBaseId = randomUUID();
  await app.db.insert("INSERT INTO workspaces (id, owner_id, name) VALUES ($1, $2, $3)", [workspaceId, ownerId, "Workspace"]);
  await app.db.insert("INSERT INTO knowledge_bases (id, workspace_id, name) VALUES ($1, $2, $3)", [
    knowledgeBaseId,
    workspaceId,
    "Knowledge base",
  ]);
  return knowledgeBaseId;
}

/** Saves a PDF source and puts its file in storage, where an added file is kept. Returns the storage key. */
export async function insertFile(app: TestApp, knowledgeBaseId: string): Promise<string> {
  const id = randomUUID();
  const storageKey = `knowledge-bases/${knowledgeBaseId}/sources/${id}`;
  await app.storage.put(storageKey, Buffer.from("%PDF-1.7\n"), "application/pdf");
  await app.db.insert(
    `INSERT INTO sources (id, knowledge_base_id, type, name, storage_key, size_bytes, content_type)
     VALUES ($1, $2, 'pdf', 'file.pdf', $3, 9, 'application/pdf')`,
    [id, knowledgeBaseId, storageKey],
  );
  return storageKey;
}

/** Call it in beforeEach. Every call makes new ids, so tests never share data. */
export async function seedAccounts(app: TestApp): Promise<AccountsSeed> {
  const userA = await app.createUser();
  const userB = await app.createUser();
  const knowledgeBasesOfA = [await insertKnowledgeBase(app, userA), await insertKnowledgeBase(app, userA)];
  const knowledgeBaseOfB = await insertKnowledgeBase(app, userB);
  const filesOfA = [];
  for (const knowledgeBaseId of knowledgeBasesOfA) {
    filesOfA.push(await insertFile(app, knowledgeBaseId), await insertFile(app, knowledgeBaseId));
  }
  return { userA, userB, knowledgeBasesOfA, knowledgeBaseOfB, filesOfA, filesOfB: [await insertFile(app, knowledgeBaseOfB)] };
}

/** Call it in afterEach. Deletes the files of every seeded knowledge base, then the users with everything they own. */
export async function removeAccountsSeed(app: TestApp, seed: AccountsSeed): Promise<void> {
  await Promise.all(
    [...seed.knowledgeBasesOfA, seed.knowledgeBaseOfB].flatMap(id => [
      app.storage.deletePrefix(`knowledge-bases/${id}/`),
      app.storage.deletePrefix(`tmp/${id}/`),
    ]),
  );
  await app.db.execute("DELETE FROM users WHERE id = ANY($1::uuid[])", [[seed.userA, seed.userB]]);
}
