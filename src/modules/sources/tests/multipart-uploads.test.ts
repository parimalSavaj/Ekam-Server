import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import {
  cancel,
  complete,
  confirm,
  MIB,
  type MultipartUpload,
  pdf,
  requestLink,
  sendAllParts,
  sendPart,
} from "./file-upload.helpers.js";
import { permanentPrefix, removeSourcesSeed, seedSources, type SourcesSeed, temporaryPrefix } from "./seed/sources.seed.js";

/** Just over the 8 MiB a file can have to be sent in one go, so it is sent as two parts: 8 MiB and 1 MiB. */
const BIG_FILE_BYTES = 9 * MIB;

describe("Big file uploads (in parts)", () => {
  let app: TestApp;
  let seed: SourcesSeed;
  /** The same content in every test, made once. */
  const body = pdf(BIG_FILE_BYTES);

  beforeAll(async () => {
    app = await TestApp.start();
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

  async function startUpload(name = "big.pdf"): Promise<MultipartUpload> {
    const upload = await requestLink(app, seed.userA, seed.knowledgeBaseA, name, BIG_FILE_BYTES);
    if (upload.kind !== "multipart") throw new Error("Expected an upload in parts");
    return upload;
  }

  function temporaryKey(uploadId: string): string {
    return `${temporaryPrefix(seed.knowledgeBaseA.id)}${uploadId}`;
  }

  it("adds a big file: send the parts, join them, then confirm", async () => {
    const upload = await startUpload();
    const parts = await sendAllParts(upload, body);

    const completed = await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, parts);
    expect(completed.status).toBe(200);
    expect(await app.storage.exists(temporaryKey(upload.uploadId))).toBe(true);

    const confirmed = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId: upload.uploadId, name: "big.pdf" }]);
    expect(confirmed.data.files[0]?.source).toMatchObject({ id: upload.uploadId, type: "pdf", sizeBytes: BIG_FILE_BYTES });
    expect(await app.storage.exists(`${permanentPrefix(seed.knowledgeBaseA.id)}${upload.uploadId}`)).toBe(true);
    expect(await app.storage.exists(temporaryKey(upload.uploadId))).toBe(false);
  });

  it("accepts the parts listed in any order", async () => {
    const upload = await startUpload();
    const parts = await sendAllParts(upload, body);

    const completed = await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, [...parts].reverse());

    expect(completed.status).toBe(200);
  });

  it("succeeds again when the parts were already joined, because the first answer can be lost", async () => {
    const upload = await startUpload();
    const parts = await sendAllParts(upload, body);
    await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, parts);

    const again = await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, parts);

    expect(again.status).toBe(200);
  });

  it("continues after the parts that already arrived", async () => {
    const upload = await startUpload();
    // Part 1 arrived, then the connection was lost. Later only part 2 is sent.
    const first = await sendPart(upload, 1, body.subarray(0, upload.partSizeBytes));
    const second = await sendPart(upload, 2, body.subarray(upload.partSizeBytes));

    const completed = await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, [
      { partNumber: 1, etag: first.headers.get("etag") ?? "" },
      { partNumber: 2, etag: second.headers.get("etag") ?? "" },
    ]);

    expect(completed.status).toBe(200);
  });

  it("lets storage refuse a part of another size than was signed", async () => {
    const upload = await startUpload();

    const answer = await sendPart(upload, 1, body.subarray(0, upload.partSizeBytes - 1));

    expect(answer.ok).toBe(false);
  });

  it("refuses to join parts with a wrong ETag", async () => {
    const upload = await startUpload();
    const parts = await sendAllParts(upload, body);

    const answer = await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, [
      parts[0]!,
      { partNumber: 2, etag: '"00000000000000000000000000000000"' },
    ]);

    expect(answer.status).toBe(400);
    expect(answer.message).toContain("could not be completed");
  });

  it("refuses to join when a part is missing", async () => {
    const upload = await startUpload();
    const parts = await sendAllParts(upload, body);

    // Without the last part, the first one is the last, so the file would be cut short.
    const answer = await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, [
      parts[0]!,
      { partNumber: 3, etag: parts[1]!.etag },
    ]);

    expect(answer.status).toBe(400);
  });

  it("refuses to join an upload that was never started", async () => {
    const answer = await complete(app, seed.userA, seed.knowledgeBaseA, crypto.randomUUID(), [{ partNumber: 1, etag: '"x"' }]);

    expect(answer.status).toBe(400);
  });

  it.each([
    ["no parts", []],
    ["part number 0", [{ partNumber: 0, etag: "x" }]],
    ["part number 101", [{ partNumber: 101, etag: "x" }]],
    ["an empty ETag", [{ partNumber: 1, etag: " " }]],
    ["the same part twice", [{ partNumber: 1, etag: "x" }, { partNumber: 1, etag: "y" }]],
  ])("refuses a list with %s", async (_case, parts) => {
    const answer = await complete(app, seed.userA, seed.knowledgeBaseA, crypto.randomUUID(), parts);

    expect(answer.status).toBe(400);
  });

  it("cancels an upload while its parts are still arriving, so no parts stay in storage", async () => {
    const upload = await startUpload();
    const first = await sendPart(upload, 1, body.subarray(0, upload.partSizeBytes));
    expect(await app.storage.multipartUploads(temporaryPrefix(seed.knowledgeBaseA.id))).toBe(1);

    const answer = await cancel(app, seed.userA, seed.knowledgeBaseA, upload.uploadId);

    expect(answer.status).toBe(200);
    expect(await app.storage.multipartUploads(temporaryPrefix(seed.knowledgeBaseA.id))).toBe(0);
    const completed = await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, [
      { partNumber: 1, etag: first.headers.get("etag") ?? "" },
    ]);
    expect(completed.status).toBe(400);
  });

  it("cancels an upload after its parts were joined", async () => {
    const upload = await startUpload();
    await complete(app, seed.userA, seed.knowledgeBaseA, upload.uploadId, await sendAllParts(upload, body));

    await cancel(app, seed.userA, seed.knowledgeBaseA, upload.uploadId);

    expect(await app.storage.exists(temporaryKey(upload.uploadId))).toBe(false);
  });

  it("does not let another user join the parts through their own knowledge base", async () => {
    const upload = await startUpload();
    const parts = await sendAllParts(upload, body);

    const answer = await complete(app, seed.userB, seed.knowledgeBaseB, upload.uploadId, parts);

    expect(answer.status).toBe(400);
    expect(await app.storage.multipartUploads(temporaryPrefix(seed.knowledgeBaseA.id))).toBe(1);
  });
});
