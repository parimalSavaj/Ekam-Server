import { randomUUID } from "node:crypto";
import type { TestApp } from "../../../../../tests/setup/test-app.js";

export type SeededWorkspace = { id: string; name: string };

export type WorkspacesSeed = {
  /** The ids of two users who have nothing to do with each other. */
  userA: string;
  userB: string;
  /** Each user owns one workspace. */
  workspaceA: SeededWorkspace;
  workspaceB: SeededWorkspace;
};

/** Saves a workspace directly in the database, so a test can also choose how old it is. */
export async function insertWorkspace(
  app: TestApp,
  ownerId: string,
  name: string,
  createdAt: Date = new Date(),
): Promise<SeededWorkspace> {
  const id = randomUUID();
  await app.db.insert(
    "INSERT INTO workspaces (id, owner_id, name, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)",
    [id, ownerId, name, createdAt],
  );
  return { id, name };
}

/** Call it in beforeEach. Every call makes new ids, so tests never share data. */
export async function seedWorkspaces(app: TestApp): Promise<WorkspacesSeed> {
  const userA = await app.createUser();
  const userB = await app.createUser();
  return {
    userA,
    userB,
    workspaceA: await insertWorkspace(app, userA, "Workspace of A"),
    workspaceB: await insertWorkspace(app, userB, "Workspace of B"),
  };
}

/** Call it in afterEach. The database deletes everything the users own together with them. */
export async function removeWorkspacesSeed(app: TestApp, seed: WorkspacesSeed): Promise<void> {
  await app.db.execute("DELETE FROM users WHERE id = ANY($1::uuid[])", [[seed.userA, seed.userB]]);
}
