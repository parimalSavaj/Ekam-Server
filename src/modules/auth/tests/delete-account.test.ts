import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import type { AuthHooks } from "../../../shared/services/auth/auth.types.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { AuthFactory } from "../auth.factory.js";
import { type AccountsSeed, insertFile, removeAccountsSeed, seedAccounts } from "./seed/accounts.seed.js";

/** Keeps the test output readable. */
const silentLogger: ILoggerService = {
  info: () => {},
  error: () => {},
  runWithRequestId: (_requestId, callback) => callback(),
};

/** An address where nothing runs, so every request to it is refused at once. */
const NOTHING_RUNS_HERE = "http://127.0.0.1:1";

// Deleting an account is a route of the login library (Better Auth), which tests replace with a fake login.
// Ekam's own part is the hook the library calls first. These tests call that hook, then delete the account
// the way the library does: only when the hook succeeded (see deleteUser.beforeDelete in create-auth.ts).
describe("Deleting an account", () => {
  let app: TestApp;
  let hooks: AuthHooks;
  let hooksWithoutStorage: AuthHooks;
  let seed: AccountsSeed;

  beforeAll(async () => {
    app = await TestApp.start();
    hooks = AuthFactory.createHooks(app.db, silentLogger, inject("storageOptions"));
    hooksWithoutStorage = AuthFactory.createHooks(app.db, silentLogger, {
      ...inject("storageOptions"),
      endpoint: NOTHING_RUNS_HERE,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    seed = await seedAccounts(app);
  });

  afterEach(async () => {
    if (seed) await removeAccountsSeed(app, seed);
  });

  /** What the login library does: run the hook, and delete the account only when it succeeded. */
  async function deleteAccount(withHooks: AuthHooks, userId: string): Promise<void> {
    await withHooks.beforeDeleteUser(userId);
    await app.db.execute("DELETE FROM users WHERE id = $1", [userId]);
  }

  async function userExists(userId: string): Promise<boolean> {
    return (await app.db.selectOne("SELECT id FROM users WHERE id = $1", [userId])) !== null;
  }

  async function existingFiles(keys: string[]): Promise<string[]> {
    const found = await Promise.all(keys.map(async key => ((await app.storage.exists(key)) ? [key] : [])));
    return found.flat();
  }

  it("deletes every stored file of the account, in all its workspaces and knowledge bases", async () => {
    await deleteAccount(hooks, seed.userA);

    expect(await existingFiles(seed.filesOfA)).toEqual([]);
    expect(await userExists(seed.userA)).toBe(false);
  });

  it("deletes the workspaces, knowledge bases and sources of the account with it", async () => {
    await deleteAccount(hooks, seed.userA);

    const left = await app.db.select(
      "SELECT id FROM sources WHERE knowledge_base_id = ANY($1::uuid[])",
      [seed.knowledgeBasesOfA],
    );
    const workspaces = await app.db.select("SELECT id FROM workspaces WHERE owner_id = $1", [seed.userA]);
    expect(left).toEqual([]);
    expect(workspaces).toEqual([]);
  });

  it("keeps the files and data of other accounts", async () => {
    await deleteAccount(hooks, seed.userA);

    expect(await existingFiles(seed.filesOfB)).toEqual(seed.filesOfB);
    expect(await userExists(seed.userB)).toBe(true);
  });

  it("deletes an account that has no files", async () => {
    const userId = await app.createUser();

    await deleteAccount(hooks, userId);

    expect(await userExists(userId)).toBe(false);
  });

  it("stops when storage is down, so the account and all its files stay and the user can try again", async () => {
    await expect(deleteAccount(hooksWithoutStorage, seed.userA)).rejects.toThrow("Could not delete your files");

    expect(await userExists(seed.userA)).toBe(true);
    expect(await existingFiles(seed.filesOfA)).toEqual(seed.filesOfA);

    // Once storage is back, trying again works.
    await deleteAccount(hooks, seed.userA);
    expect(await userExists(seed.userA)).toBe(false);
    expect(await existingFiles(seed.filesOfA)).toEqual([]);
  });

  it("still deletes an account without files when storage is down, because no file has to be removed", async () => {
    const userId = await app.createUser();

    await deleteAccount(hooksWithoutStorage, userId);

    expect(await userExists(userId)).toBe(false);
  });

  it("works again when it is called twice, as after a lost answer", async () => {
    await hooks.beforeDeleteUser(seed.userA);

    await expect(hooks.beforeDeleteUser(seed.userA)).resolves.toBeUndefined();
  });

  it("leaves uploads that were never added to the storage cleanup rule", async () => {
    const knowledgeBaseId = seed.knowledgeBasesOfA[0]!;
    const waiting = `tmp/${knowledgeBaseId}/${crypto.randomUUID()}`;
    await app.storage.put(waiting, Buffer.from("not added yet"));
    // Another added file, to be sure the hook really ran.
    const added = await insertFile(app, knowledgeBaseId);

    await deleteAccount(hooks, seed.userA);

    // The bucket's lifecycle rule deletes files under tmp/ within a day; no database row points to them.
    expect(await app.storage.exists(waiting)).toBe(true);
    expect(await app.storage.exists(added)).toBe(false);
  });
});
