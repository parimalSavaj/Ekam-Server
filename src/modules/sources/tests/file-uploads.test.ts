import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApp } from "../../../../tests/setup/test-app.js";
import {
  cancel,
  complete,
  confirm,
  MIB,
  pdf,
  requestLink,
  requestLinks,
  sendSingle,
  text,
  uploadSmall,
} from "./file-upload.helpers.js";
import {
  insertKnowledgeBase,
  insertWebPage,
  permanentPrefix,
  removeSourcesSeed,
  seedSources,
  type SourcesSeed,
  temporaryPrefix,
} from "./seed/sources.seed.js";

/** Smaller than the real limit of 200 sources, so the tests stay short. The rule is the same. */
const SOURCE_LIMIT = 3;
/** Smaller than the real 30 link requests per minute. */
const LINK_REQUEST_LIMIT = 3;
/** Smaller than the real 50 MB, so a file over the limit is quick to send. */
const SMALL_FILE_LIMIT = 1024;
/** An address where nothing runs, so every request to it is refused at once. */
const NOTHING_RUNS_HERE = "http://127.0.0.1:1";

describe("File uploads", () => {
  let app: TestApp;
  let appWithSmallFiles: TestApp;
  let appWithFewLinks: TestApp;
  let appWithoutStorage: TestApp;
  let seed: SourcesSeed;

  beforeAll(async () => {
    app = await TestApp.start({ maxSourcesPerKnowledgeBase: SOURCE_LIMIT });
    appWithSmallFiles = await TestApp.start({ maxFileBytes: SMALL_FILE_LIMIT });
    appWithFewLinks = await TestApp.start({ maxLinkRequestsPerMinute: LINK_REQUEST_LIMIT });
    appWithoutStorage = await TestApp.start({ storage: { endpoint: NOTHING_RUNS_HERE } });
  });

  afterAll(async () => {
    // All apps share the database of this file, and closing an app closes it. So the first app is closed last.
    await appWithoutStorage?.close();
    await appWithFewLinks?.close();
    await appWithSmallFiles?.close();
    await app?.close();
  });

  beforeEach(async () => {
    seed = await seedSources(app);
  });

  afterEach(async () => {
    if (seed) await removeSourcesSeed(app, seed);
  });

  async function countSources(knowledgeBaseId: string): Promise<number> {
    const rows = await app.db.select("SELECT id FROM sources WHERE knowledge_base_id = $1", [knowledgeBaseId]);
    return rows.length;
  }

  describe("upload links", () => {
    it("gives a link for a small file, and saves nothing yet", async () => {
      const answer = await requestLinks(app, seed.userA, seed.knowledgeBaseA, [{ name: "report.pdf", sizeBytes: 1000 }]);

      expect(answer.status).toBe(200);
      expect(answer.data.files).toHaveLength(1);
      expect(answer.data.files[0]).toMatchObject({ name: "report.pdf", error: null, upload: { kind: "single" } });
      expect(await countSources(seed.knowledgeBaseA.id)).toBe(0);
      expect(await app.storage.keys(temporaryPrefix(seed.knowledgeBaseA.id))).toEqual([]);
    });

    it("gives a link in parts for a file over 8 MiB", async () => {
      const answer = await requestLinks(app, seed.userA, seed.knowledgeBaseA, [{ name: "big.pdf", sizeBytes: 9 * MIB }]);

      const upload = answer.data.files[0]?.upload;
      expect(upload?.kind).toBe("multipart");
      if (upload?.kind !== "multipart") return;
      // Parts of 8 MiB, and the last one carries the rest.
      expect(upload.partSizeBytes).toBe(8 * MIB);
      expect(upload.parts.map(part => part.partNumber)).toEqual([1, 2]);
    });

    it("answers for each file on its own, so one bad file does not stop the others", async () => {
      const answer = await requestLinks(app, seed.userA, seed.knowledgeBaseA, [
        { name: "good.txt", sizeBytes: 10 },
        { name: "program.exe", sizeBytes: 10 },
        { name: "no-extension", sizeBytes: 10 },
        { name: "empty.pdf", sizeBytes: 0 },
        { name: "huge.pdf", sizeBytes: 51 * MIB },
        { name: "\u202e\u202e", sizeBytes: 10 },
      ]);

      expect(answer.status).toBe(200);
      const [good, exe, noExtension, empty, huge, invisible] = answer.data.files;
      expect(good).toMatchObject({ error: null, upload: { kind: "single" } });
      expect(exe).toMatchObject({ upload: null, error: expect.stringContaining("not supported") });
      expect(noExtension).toMatchObject({ upload: null, error: expect.stringContaining("not supported") });
      expect(empty).toMatchObject({ upload: null, error: "The file is empty." });
      expect(huge).toMatchObject({ upload: null, error: expect.stringContaining("50 MB") });
      expect(invisible).toMatchObject({ upload: null, error: "The file needs a name." });
    });

    it("gives every file its own upload id", async () => {
      const answer = await requestLinks(app, seed.userA, seed.knowledgeBaseA, [
        { name: "a.txt", sizeBytes: 10 },
        { name: "b.txt", sizeBytes: 10 },
      ]);

      const ids = answer.data.files.map(file => file.upload?.uploadId);
      expect(new Set(ids).size).toBe(2);
    });

    it.each([
      ["no files", []],
      ["21 files", Array.from({ length: 21 }, (_, index) => ({ name: `${index}.txt`, sizeBytes: 10 }))],
      ["a file without a size", [{ name: "a.txt" }]],
      ["a negative size", [{ name: "a.txt", sizeBytes: -1 }]],
      ["a name of 256 characters", [{ name: `${"a".repeat(252)}.txt`, sizeBytes: 10 }]],
    ])("refuses a request with %s", async (_case, files) => {
      const answer = await app.request("POST", `/api/workspaces/${seed.knowledgeBaseA.workspaceId}/knowledge-bases/${seed.knowledgeBaseA.id}/sources/files/upload-urls`, {
        as: seed.userA,
        body: { files },
      });

      expect(answer.status).toBe(400);
    });

    it("lets storage itself refuse a file bigger than the limit", async () => {
      // The browser says the file is small, then sends a bigger one. The signed link does not allow it.
      const upload = await requestLink(appWithSmallFiles, seed.userA, seed.knowledgeBaseA, "notes.txt", 100);
      if (upload.kind !== "single") throw new Error("Expected a small file upload");

      const sent = await sendSingle(upload, text("x".repeat(SMALL_FILE_LIMIT + 1)));

      expect(sent.ok).toBe(false);
      expect(await app.storage.exists(`${temporaryPrefix(seed.knowledgeBaseA.id)}${upload.uploadId}`)).toBe(false);
    });

    it("refuses links when the user asks too often", async () => {
      const answers = [];
      for (let index = 0; index <= LINK_REQUEST_LIMIT; index++) {
        answers.push(await requestLinks(appWithFewLinks, seed.userA, seed.knowledgeBaseA, [{ name: "a.txt", sizeBytes: 10 }]));
      }

      expect(answers.map(answer => answer.status)).toEqual([...Array(LINK_REQUEST_LIMIT).fill(200), 429]);
    });

    it("counts the link requests of each user separately", async () => {
      for (let index = 0; index < LINK_REQUEST_LIMIT; index++) {
        await requestLinks(appWithFewLinks, seed.userA, seed.knowledgeBaseA, [{ name: "a.txt", sizeBytes: 10 }]);
      }

      const answer = await requestLinks(appWithFewLinks, seed.userB, seed.knowledgeBaseB, [{ name: "a.txt", sizeBytes: 10 }]);

      expect(answer.status).toBe(200);
    });

    it("refuses links when storage is down, so nobody sends a file that cannot arrive", async () => {
      const answer = await requestLinks(appWithoutStorage, seed.userA, seed.knowledgeBaseA, [{ name: "a.txt", sizeBytes: 10 }]);

      expect(answer.status).toBe(503);
    });

    it("still explains bad files when storage is down, because they need no storage", async () => {
      const answer = await requestLinks(appWithoutStorage, seed.userA, seed.knowledgeBaseA, [{ name: "a.exe", sizeBytes: 10 }]);

      expect(answer.status).toBe(200);
      expect(answer.data.files[0]?.error).toContain("not supported");
    });
  });

  describe("adding files (confirm)", () => {
    it("adds a PDF: the file moves to its permanent place and the source is stored", async () => {
      const body = pdf(500);
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", body);

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);

      expect(answer.status).toBe(200);
      expect(answer.data.files[0]).toMatchObject({
        uploadId,
        error: null,
        retryable: false,
        source: {
          id: uploadId,
          knowledgeBaseId: seed.knowledgeBaseA.id,
          type: "pdf",
          name: "report.pdf",
          url: null,
          sizeBytes: 500,
          contentType: "application/pdf",
          status: "stored",
        },
      });
      expect(await app.storage.keys(permanentPrefix(seed.knowledgeBaseA.id))).toEqual([
        `${permanentPrefix(seed.knowledgeBaseA.id)}${uploadId}`,
      ]);
      expect(await app.storage.keys(temporaryPrefix(seed.knowledgeBaseA.id))).toEqual([]);
    });

    it.each([
      ["notes.txt", "text/plain"],
      ["README.md", "text/markdown"],
      ["guide.markdown", "text/markdown"],
      ["table.csv", "text/csv"],
      ["data.json", "application/json"],
      ["page.html", "text/html"],
      ["page.HTM", "text/html"],
    ])("adds %s as a text file", async (name, contentType) => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, name, text());

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name }]);

      expect(answer.data.files[0]?.source).toMatchObject({ type: "text_file", name, contentType });
    });

    it("accepts UTF-16 text, as Windows programs save it", async () => {
      const body = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Hello from Notepad", "utf16le")]);
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "notepad.txt", body);

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "notepad.txt" }]);

      expect(answer.data.files[0]?.source?.type).toBe("text_file");
    });

    it.each([
      ["a path in front of the name", "C:\\Users\\me\\Documents\\report.pdf", "report.pdf"],
      ["a folder in front of the name", "folder/report.pdf", "report.pdf"],
      ["characters that flip the text direction", "invoice\u202efdp.txt.pdf", "invoicefdp.txt.pdf"],
      ["control characters", "re\u0000port\u0007.pdf", "report.pdf"],
    ])("removes %s from the saved name", async (_case, name, saved) => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, saved, pdf());

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name }]);

      expect(answer.data.files[0]?.source?.name).toBe(saved);
    });

    it.each([
      ["a PDF that is not a PDF", "fake.pdf", text("This is not a PDF")],
      ["a text file that is binary", "photo.txt", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x01])],
      ["UTF-16 text with a zero character", "broken.txt", Buffer.from([0xff, 0xfe, 0x41, 0x00, 0x00, 0x00])],
    ])("refuses %s and deletes it", async (_case, name, body) => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, name, body);

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name }]);

      expect(answer.data.files[0]).toMatchObject({ source: null, retryable: false, error: expect.stringContaining("does not match") });
      expect(await countSources(seed.knowledgeBaseA.id)).toBe(0);
      expect(await app.storage.keys(temporaryPrefix(seed.knowledgeBaseA.id))).toEqual([]);
      expect(await app.storage.keys(permanentPrefix(seed.knowledgeBaseA.id))).toEqual([]);
    });

    it("refuses a file that is bigger than the limit once it is in storage", async () => {
      // Put straight into storage, as if the signed link had not stopped it.
      const uploadId = crypto.randomUUID();
      await app.storage.put(`${temporaryPrefix(seed.knowledgeBaseA.id)}${uploadId}`, text("x".repeat(SMALL_FILE_LIMIT + 1)));

      const answer = await confirm(appWithSmallFiles, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "big.txt" }]);

      expect(answer.data.files[0]).toMatchObject({ source: null, retryable: false, error: expect.stringContaining("too large") });
      expect(await app.storage.keys(temporaryPrefix(seed.knowledgeBaseA.id))).toEqual([]);
    });

    it("refuses a file name of a type that is not supported", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "notes.txt", text());

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "notes.exe" }]);

      expect(answer.data.files[0]).toMatchObject({ source: null, retryable: false, error: expect.stringContaining("not supported") });
    });

    it("answers that an upload was never sent or has expired", async () => {
      const upload = await requestLink(app, seed.userA, seed.knowledgeBaseA, "never-sent.pdf", 100);

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId: upload.uploadId, name: "never-sent.pdf" }]);

      expect(answer.status).toBe(200);
      expect(answer.data.files[0]).toMatchObject({
        source: null,
        retryable: false,
        error: expect.stringContaining("not found or has expired"),
      });
    });

    it("answers for each file on its own, so one bad file does not stop the others", async () => {
      const good = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "good.pdf", pdf());
      const missing = crypto.randomUUID();

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [
        { uploadId: missing, name: "missing.pdf" },
        { uploadId: good, name: "good.pdf" },
      ]);

      expect(answer.data.files.map(file => file.uploadId)).toEqual([missing, good]);
      expect(answer.data.files[0]?.source).toBeNull();
      expect(answer.data.files[1]?.source?.id).toBe(good);
    });

    it("gives the same single source when the same upload is confirmed again", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      const first = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);
      const second = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);

      expect(second.data.files[0]?.source).toEqual(first.data.files[0]?.source);
      expect(await countSources(seed.knowledgeBaseA.id)).toBe(1);
    });

    it("gives the same single source when the same upload is confirmed many times at the same moment", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      const answers = await Promise.all(
        Array.from({ length: 5 }, () => confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }])),
      );

      expect(answers.map(answer => answer.data.files[0]?.source?.id)).toEqual(Array(5).fill(uploadId));
      expect(await countSources(seed.knowledgeBaseA.id)).toBe(1);
      expect(await app.storage.keys(permanentPrefix(seed.knowledgeBaseA.id))).toHaveLength(1);
      expect(await app.storage.keys(temporaryPrefix(seed.knowledgeBaseA.id))).toEqual([]);
    });

    it("confirms a file only into the knowledge base it was uploaded for", async () => {
      const otherKnowledgeBase = await insertKnowledgeBase(app, seed.userA);
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      const answer = await confirm(app, seed.userA, otherKnowledgeBase, [{ uploadId, name: "report.pdf" }]);

      expect(answer.data.files[0]?.error).toContain("not found or has expired");
      expect(await countSources(otherKnowledgeBase.id)).toBe(0);
      // The file is still waiting where it was uploaded, so it can be confirmed there.
      expect(await app.storage.exists(`${temporaryPrefix(seed.knowledgeBaseA.id)}${uploadId}`)).toBe(true);
    });

    it.each([
      ["no files", []],
      ["an upload id that is not valid", [{ uploadId: "not-an-id", name: "a.pdf" }]],
      ["a file without a name", [{ uploadId: crypto.randomUUID() }]],
      ["the same upload twice", (() => { const id = crypto.randomUUID(); return [{ uploadId: id, name: "a.pdf" }, { uploadId: id, name: "a.pdf" }]; })()],
      ["21 files", Array.from({ length: 21 }, (_, index) => ({ uploadId: crypto.randomUUID(), name: `${index}.pdf` }))],
    ])("refuses a confirm with %s", async (_case, files) => {
      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, files as { uploadId: string; name: string }[]);

      expect(answer.status).toBe(400);
    });

    it("asks to try again when storage is down, because the file is still waiting", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      const answer = await confirm(appWithoutStorage, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);

      expect(answer.data.files[0]).toMatchObject({ source: null, retryable: true });
      expect(await countSources(seed.knowledgeBaseA.id)).toBe(0);
      // Once storage is back, the same upload is added.
      const again = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);
      expect(again.data.files[0]?.source?.id).toBe(uploadId);
    });

    it("still answers with the source when storage is down, if it was already added", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());
      const first = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);

      // The first answer was lost on its way to the browser, which asks again while storage is down.
      const again = await confirm(appWithoutStorage, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);

      expect(again.data.files[0]?.source).toEqual(first.data.files[0]?.source);
    });
  });

  describe("source limit", () => {
    it("refuses links when the knowledge base is full, counting web pages too", async () => {
      for (let index = 1; index <= SOURCE_LIMIT; index++) {
        await insertWebPage(app, seed.knowledgeBaseA.id, `https://example.com/${index}`);
      }

      const answer = await requestLinks(app, seed.userA, seed.knowledgeBaseA, [{ name: "a.pdf", sizeBytes: 10 }]);

      expect(answer.status).toBe(409);
      expect(answer.message).toContain(String(SOURCE_LIMIT));
    });

    it("keeps the file waiting when the knowledge base filled up before confirm", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());
      for (let index = 1; index <= SOURCE_LIMIT; index++) {
        await insertWebPage(app, seed.knowledgeBaseA.id, `https://example.com/${index}`);
      }

      const answer = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);

      expect(answer.data.files[0]).toMatchObject({ source: null, retryable: true, error: expect.stringContaining("full") });
      expect(await app.storage.exists(`${temporaryPrefix(seed.knowledgeBaseA.id)}${uploadId}`)).toBe(true);
    });

    it("holds when many files are confirmed at the same moment, and leaves no extra files behind", async () => {
      const uploadIds = [];
      for (let index = 0; index < SOURCE_LIMIT + 2; index++) {
        uploadIds.push(await uploadSmall(app, seed.userA, seed.knowledgeBaseA, `${index}.pdf`, pdf()));
      }

      const answers = await Promise.all(
        uploadIds.map((uploadId, index) => confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: `${index}.pdf` }])),
      );

      const added = answers.filter(answer => answer.data.files[0]?.source !== null);
      expect(added).toHaveLength(SOURCE_LIMIT);
      expect(await countSources(seed.knowledgeBaseA.id)).toBe(SOURCE_LIMIT);
      // Only the added files have a permanent copy. The others still wait, to be added once there is room.
      expect(await app.storage.keys(permanentPrefix(seed.knowledgeBaseA.id))).toHaveLength(SOURCE_LIMIT);
      expect(await app.storage.keys(temporaryPrefix(seed.knowledgeBaseA.id))).toHaveLength(2);
    });
  });

  describe("cancel", () => {
    it("deletes a file that was sent but not added", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      const answer = await cancel(app, seed.userA, seed.knowledgeBaseA, uploadId);

      expect(answer.status).toBe(200);
      expect(await app.storage.keys(temporaryPrefix(seed.knowledgeBaseA.id))).toEqual([]);
      const confirmed = await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);
      expect(confirmed.data.files[0]?.error).toContain("not found or has expired");
    });

    it("succeeds again when the upload is already gone", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());
      await cancel(app, seed.userA, seed.knowledgeBaseA, uploadId);

      const answer = await cancel(app, seed.userA, seed.knowledgeBaseA, uploadId);

      expect(answer.status).toBe(200);
    });

    it("does not touch a file that was already added", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());
      await confirm(app, seed.userA, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]);

      await cancel(app, seed.userA, seed.knowledgeBaseA, uploadId);

      expect(await countSources(seed.knowledgeBaseA.id)).toBe(1);
      expect(await app.storage.exists(`${permanentPrefix(seed.knowledgeBaseA.id)}${uploadId}`)).toBe(true);
    });
  });

  describe("privacy", () => {
    it("refuses every request without login", async () => {
      const uploadId = crypto.randomUUID();
      const base = `/api/workspaces/${seed.knowledgeBaseA.workspaceId}/knowledge-bases/${seed.knowledgeBaseA.id}/sources/files`;

      const answers = await Promise.all([
        app.request("POST", `${base}/upload-urls`, { body: { files: [{ name: "a.pdf", sizeBytes: 10 }] } }),
        app.request("POST", `${base}/confirm`, { body: { files: [{ uploadId, name: "a.pdf" }] } }),
        app.request("POST", `${base}/uploads/${uploadId}/complete`, { body: { parts: [{ partNumber: 1, etag: "x" }] } }),
        app.request("DELETE", `${base}/uploads/${uploadId}`),
      ]);

      expect(answers.map(answer => answer.status)).toEqual([401, 401, 401, 401]);
    });

    it("does not let another user upload to, confirm in or cancel in a knowledge base", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      const answers = await Promise.all([
        requestLinks(app, seed.userB, seed.knowledgeBaseA, [{ name: "a.pdf", sizeBytes: 10 }]),
        confirm(app, seed.userB, seed.knowledgeBaseA, [{ uploadId, name: "report.pdf" }]),
        complete(app, seed.userB, seed.knowledgeBaseA, uploadId, [{ partNumber: 1, etag: "x" }]),
        cancel(app, seed.userB, seed.knowledgeBaseA, uploadId),
      ]);

      expect(answers.map(answer => answer.status)).toEqual([404, 404, 404, 404]);
      expect(await app.storage.exists(`${temporaryPrefix(seed.knowledgeBaseA.id)}${uploadId}`)).toBe(true);
      expect(await countSources(seed.knowledgeBaseA.id)).toBe(0);
    });

    it("does not let another user take an upload into their own knowledge base", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      const answer = await confirm(app, seed.userB, seed.knowledgeBaseB, [{ uploadId, name: "report.pdf" }]);

      expect(answer.data.files[0]?.error).toContain("not found or has expired");
      expect(await countSources(seed.knowledgeBaseB.id)).toBe(0);
      expect(await app.storage.keys(permanentPrefix(seed.knowledgeBaseB.id))).toEqual([]);
    });

    it("does not let another user cancel an upload through their own knowledge base", async () => {
      const uploadId = await uploadSmall(app, seed.userA, seed.knowledgeBaseA, "report.pdf", pdf());

      await cancel(app, seed.userB, seed.knowledgeBaseB, uploadId);

      expect(await app.storage.exists(`${temporaryPrefix(seed.knowledgeBaseA.id)}${uploadId}`)).toBe(true);
    });
  });
});
