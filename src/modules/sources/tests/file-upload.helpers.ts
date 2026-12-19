import type { TestAnswer, TestApp } from "../../../../tests/setup/test-app.js";
import type { SeededKnowledgeBase } from "./seed/sources.seed.js";

// The steps a browser takes to add files, for the tests of this module.

export type SingleUpload = { kind: "single"; uploadId: string; url: string; fields: Record<string, string> };
export type MultipartUpload = {
  kind: "multipart";
  uploadId: string;
  partSizeBytes: number;
  parts: { partNumber: number; url: string }[];
};
export type UploadLink = { name: string; upload: SingleUpload | MultipartUpload | null; error: string | null };

export type Source = {
  id: string;
  knowledgeBaseId: string;
  type: string;
  name: string;
  url: string | null;
  sizeBytes: number | null;
  contentType: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
};
export type ConfirmResult = { uploadId: string; source: Source | null; error: string | null; retryable: boolean };

export const MIB = 1024 * 1024;

/** The start of every PDF. The content check reads only this. */
export function pdf(sizeBytes = 64): Buffer {
  const body = Buffer.alloc(sizeBytes, "a");
  Buffer.from("%PDF-1.7\n").copy(body);
  return body;
}

export function text(content = "Hello, Ekam.\n"): Buffer {
  return Buffer.from(content, "utf8");
}

export function sourcesPath(knowledgeBase: SeededKnowledgeBase): string {
  return `/api/workspaces/${knowledgeBase.workspaceId}/knowledge-bases/${knowledgeBase.id}/sources`;
}

export function requestLinks(
  app: TestApp,
  as: string,
  knowledgeBase: SeededKnowledgeBase,
  files: { name: string; sizeBytes: number }[],
): Promise<TestAnswer<{ files: UploadLink[] }>> {
  return app.request<{ files: UploadLink[] }>("POST", `${sourcesPath(knowledgeBase)}/files/upload-urls`, {
    as,
    body: { files },
  });
}

/** Asks for the link of one file and expects to get it. */
export async function requestLink(
  app: TestApp,
  as: string,
  knowledgeBase: SeededKnowledgeBase,
  name: string,
  sizeBytes: number,
): Promise<SingleUpload | MultipartUpload> {
  const answer = await requestLinks(app, as, knowledgeBase, [{ name, sizeBytes }]);
  const upload = answer.data?.files[0]?.upload;
  if (answer.status !== 200 || !upload) throw new Error(`No upload link: ${answer.status} ${answer.message ?? answer.data?.files[0]?.error}`);
  return upload;
}

/** Sends a small file to storage the way a browser does: a form with the signed fields, then the file. */
export async function sendSingle(upload: SingleUpload, body: Buffer): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(upload.fields)) form.append(name, value);
  form.append("file", new Blob([new Uint8Array(body)]));
  return fetch(upload.url, { method: "POST", body: form });
}

/** Sends one part of a big file. Returns the storage answer; its ETag header names the part when it worked. */
export async function sendPart(upload: MultipartUpload, partNumber: number, body: Buffer): Promise<Response> {
  const part = upload.parts.find(candidate => candidate.partNumber === partNumber);
  if (!part) throw new Error(`The upload has no part ${partNumber}`);
  return fetch(part.url, { method: "PUT", body: new Uint8Array(body) });
}

/** Sends every part of a big file and returns their numbers and ETags, ready for complete. */
export async function sendAllParts(upload: MultipartUpload, body: Buffer): Promise<{ partNumber: number; etag: string }[]> {
  const sent: { partNumber: number; etag: string }[] = [];
  for (const part of upload.parts) {
    const start = (part.partNumber - 1) * upload.partSizeBytes;
    const answer = await sendPart(upload, part.partNumber, body.subarray(start, start + upload.partSizeBytes));
    const etag = answer.headers.get("etag");
    if (!answer.ok || etag === null) throw new Error(`Part ${part.partNumber} was refused: ${answer.status}`);
    sent.push({ partNumber: part.partNumber, etag });
  }
  return sent;
}

export function complete(
  app: TestApp,
  as: string,
  knowledgeBase: SeededKnowledgeBase,
  uploadId: string,
  parts: { partNumber: number; etag: string }[],
): Promise<TestAnswer<{ uploadId: string }>> {
  return app.request("POST", `${sourcesPath(knowledgeBase)}/files/uploads/${uploadId}/complete`, { as, body: { parts } });
}

export function cancel(
  app: TestApp,
  as: string,
  knowledgeBase: SeededKnowledgeBase,
  uploadId: string,
): Promise<TestAnswer<{ uploadId: string }>> {
  return app.request("DELETE", `${sourcesPath(knowledgeBase)}/files/uploads/${uploadId}`, { as });
}

export function confirm(
  app: TestApp,
  as: string,
  knowledgeBase: SeededKnowledgeBase,
  files: { uploadId: string; name: string }[],
): Promise<TestAnswer<{ files: ConfirmResult[] }>> {
  return app.request<{ files: ConfirmResult[] }>("POST", `${sourcesPath(knowledgeBase)}/files/confirm`, {
    as,
    body: { files },
  });
}

/** Asks for a link and sends a small file to it, without confirming. Returns the upload id. */
export async function uploadSmall(
  app: TestApp,
  as: string,
  knowledgeBase: SeededKnowledgeBase,
  name: string,
  body: Buffer,
): Promise<string> {
  const upload = await requestLink(app, as, knowledgeBase, name, body.length);
  if (upload.kind !== "single") throw new Error("Expected a small file upload");
  const sent = await sendSingle(upload, body);
  if (!sent.ok) throw new Error(`Storage refused the file: ${sent.status} ${await sent.text()}`);
  return upload.uploadId;
}
