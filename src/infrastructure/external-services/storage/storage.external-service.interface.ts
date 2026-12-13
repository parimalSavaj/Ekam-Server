import type {
  CompletedPart,
  CreateUploadUrlParams,
  ObjectInfo,
  StartMultipartUploadParams,
  UploadUrl,
} from "./storage.types.js";

/** Object storage for uploaded source files. */
export interface IStorageExternalService {
  /** Resolves when the storage server answers and the bucket can be used. Throws within a few seconds otherwise. */
  checkAvailable(): Promise<void>;
  /** A short-lived link a browser uses to upload one file straight to this key. */
  createUploadUrl(params: CreateUploadUrlParams): Promise<UploadUrl>;
  /**
   * Starts a multipart upload for big files and returns one short-lived link per part, in part order
   * (the first link is for part 1). Each link is signed for the exact size of its part, so storage
   * rejects a part sent with a different size. The browser sends each part with PUT and keeps the
   * ETag header of the answer. The storage server keeps the upload id, so callers only need the key.
   */
  startMultipartUpload(params: StartMultipartUploadParams): Promise<string[]>;
  /**
   * Joins the uploaded parts of the multipart upload in progress for this key into one object.
   * Returns false when no upload is in progress for the key or storage refuses the parts (a wrong
   * ETag, a part that was never sent). Throws for any other failure.
   */
  completeMultipartUpload(key: string, parts: readonly CompletedPart[]): Promise<boolean>;
  /** Cancels every multipart upload in progress for the key and frees its parts. None in progress is not an error. */
  abortMultipartUploads(key: string): Promise<void>;
  /** Size and content type of the object, or null when it does not exist. */
  head(key: string): Promise<ObjectInfo | null>;
  /** The first bytes of the object (fewer when it is shorter). */
  readStart(key: string, byteCount: number): Promise<Buffer>;
  /** Copies the object inside the bucket and sets its content type. Throws if the source is missing. */
  copy(fromKey: string, toKey: string, contentType: string): Promise<void>;
  /** Deletes the objects. Keys that do not exist are not an error. Throws if any deletion fails. */
  deleteMany(keys: readonly string[]): Promise<void>;
}
