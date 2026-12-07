/** Connection settings for an S3-compatible bucket (Amazon S3 in production, Silo in development). */
export type StorageOptions = {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Set for Silo or another S3-compatible server; leave out for Amazon S3. */
  endpoint?: string | undefined;
  /** The same server as the browser reaches it. Upload links are signed for this address. */
  publicEndpoint?: string | undefined;
  /** Silo needs path-style addressing (http://host/bucket/key). */
  forcePathStyle: boolean;
};

export type CreateUploadUrlParams = {
  key: string;
  /** The only content type the upload may carry. */
  contentType: string;
  /** The largest file the upload may carry, in bytes. */
  maxBytes: number;
  expiresInSeconds: number;
};

/** A browser uploads by sending a multipart form to url with every field first and the file last. */
export type UploadUrl = {
  url: string;
  fields: Record<string, string>;
};

/**
 * Most parts one file is cut into. It keeps the "complete" request (which lists every part) well
 * under the request size limit. Shared by the use case that creates the links and the validation
 * schema that checks the completed parts, so the two stay in step.
 */
export const MAX_MULTIPART_PARTS = 100;

export type StartMultipartUploadParams = {
  key: string;
  /** Content type the finished object is stored with. */
  contentType: string;
  /** Size of every part, in order. Signed into each part's link so storage enforces it. The last entry can be smaller. */
  partSizesBytes: readonly number[];
  expiresInSeconds: number;
};

/** One part of a multipart upload as the storage server reports it after the part was sent. */
export type CompletedPart = {
  /** 1-based position of the part in the file. */
  partNumber: number;
  etag: string;
};

export type ObjectInfo = {
  sizeBytes: number;
  contentType: string | undefined;
};
