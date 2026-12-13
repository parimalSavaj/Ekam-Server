import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { IStorageExternalService } from "./storage.external-service.interface.js";
import type {
  CompletedPart,
  CreateUploadUrlParams,
  ObjectInfo,
  StartMultipartUploadParams,
  StorageOptions,
  UploadUrl,
} from "./storage.types.js";

// DeleteObjects accepts at most 1000 keys per request.
const DELETE_BATCH_SIZE = 1000;

// Time limits, so storage that does not answer can never keep a request waiting forever.
/** The quick "is storage working" check. */
const CHECK_TIMEOUT_MS = 3_000;
/** Opening a connection to storage. */
const CONNECT_TIMEOUT_MS = 3_000;
/** One storage operation, including the SDK's own retries. */
const OPERATION_TIMEOUT_MS = 15_000;
/** Copying a file or joining its parts: storage does real work before it answers. */
const LONG_OPERATION_TIMEOUT_MS = 60_000;

/** Request options that make one storage operation fail when it takes longer than the limit. */
function timeLimit(milliseconds: number): { abortSignal: AbortSignal } {
  return { abortSignal: AbortSignal.timeout(milliseconds) };
}

/** Failures are thrown to the use case, which logs them with business context. */
export class StorageExternalService implements IStorageExternalService {
  private readonly client: S3Client;
  /** Signs upload links for the address the browser uses, which can differ from the server's own. */
  private readonly publicClient: S3Client;

  constructor(private readonly options: StorageOptions) {
    this.client = this.createClient(options.endpoint);
    this.publicClient = this.createClient(options.publicEndpoint ?? options.endpoint);
  }

  async checkAvailable(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket }), timeLimit(CHECK_TIMEOUT_MS));
  }

  async createUploadUrl(params: CreateUploadUrlParams): Promise<UploadUrl> {
    const { url, fields } = await createPresignedPost(this.publicClient, {
      Bucket: this.options.bucket,
      Key: params.key,
      Expires: params.expiresInSeconds,
      Fields: { "Content-Type": params.contentType },
      // The storage server enforces these while the file streams in, so the server never sees the bytes.
      Conditions: [
        ["content-length-range", 1, params.maxBytes],
        ["eq", "$Content-Type", params.contentType],
      ],
    });
    return { url, fields };
  }

  async startMultipartUpload(params: StartMultipartUploadParams): Promise<string[]> {
    const created = await this.client.send(
      new CreateMultipartUploadCommand({ Bucket: this.options.bucket, Key: params.key, ContentType: params.contentType }),
      timeLimit(OPERATION_TIMEOUT_MS),
    );
    const uploadId = created.UploadId;
    if (!uploadId) throw new Error("Object storage returned no upload id");

    try {
      const urls: string[] = [];
      for (let index = 0; index < params.partSizesBytes.length; index++) {
        const partNumber = index + 1;
        urls.push(
          await getSignedUrl(
            this.publicClient,
            new UploadPartCommand({
              Bucket: this.options.bucket,
              Key: params.key,
              UploadId: uploadId,
              PartNumber: partNumber,
              // Signed in, so storage rejects a part sent with a different size, not just a later check.
              ContentLength: params.partSizesBytes[index],
            }),
            { expiresIn: params.expiresInSeconds },
          ),
        );
      }
      return urls;
    } catch (error) {
      // Parts that were never offered to the browser must not stay behind in storage.
      await this.abortUpload(params.key, uploadId);
      throw error;
    }
  }

  async completeMultipartUpload(key: string, parts: readonly CompletedPart[]): Promise<boolean> {
    const uploadId = (await this.findUploadIds(key)).at(-1);
    if (uploadId === undefined) {
      // No upload in progress can mean it was never started, or it already finished and this is a
      // retry of a request whose response was lost. The object existing at this exact key tells the
      // two apart, because nothing else writes here before confirm.
      return (await this.head(key)) !== null;
    }
    try {
      await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.options.bucket,
          Key: key,
          UploadId: uploadId,
          // Storage needs the parts in order.
          MultipartUpload: {
            Parts: [...parts].sort((a, b) => a.partNumber - b.partNumber).map(part => ({ PartNumber: part.partNumber, ETag: part.etag })),
          },
        }),
        timeLimit(LONG_OPERATION_TIMEOUT_MS),
      );
      return true;
    } catch (error) {
      // A wrong ETag, a missing part or a part that is too small is the caller's mistake, not a
      // storage failure. Anything else (credentials, network, a bucket problem) is rethrown so it
      // surfaces as a 500 instead of being told to "upload again".
      if (error instanceof S3ServiceException && this.isRefusedParts(error)) return false;
      throw error;
    }
  }

  async abortMultipartUploads(key: string): Promise<void> {
    for (const uploadId of await this.findUploadIds(key)) await this.abortUpload(key, uploadId);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }), timeLimit(OPERATION_TIMEOUT_MS));
      return { sizeBytes: result.ContentLength ?? 0, contentType: result.ContentType };
    } catch (error) {
      if (this.isNotFound(error)) return null;
      throw error;
    }
  }

  async readStart(key: string, byteCount: number): Promise<Buffer> {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.options.bucket, Key: key, Range: `bytes=0-${byteCount - 1}` }),
      timeLimit(OPERATION_TIMEOUT_MS),
    );
    if (!result.Body) throw new Error("Object storage returned no content");
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async copy(fromKey: string, toKey: string, contentType: string): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.options.bucket,
        Key: toKey,
        ContentType: contentType,
        MetadataDirective: "REPLACE",
        // Keys are made of ids and slashes only, so they need no URL encoding.
        CopySource: `${this.options.bucket}/${fromKey}`,
      }),
      timeLimit(LONG_OPERATION_TIMEOUT_MS),
    );
  }

  async deleteMany(keys: readonly string[]): Promise<void> {
    for (let start = 0; start < keys.length; start += DELETE_BATCH_SIZE) {
      const batch = keys.slice(start, start + DELETE_BATCH_SIZE);
      const result = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.options.bucket,
          Delete: { Objects: batch.map(key => ({ Key: key })), Quiet: true },
        }),
        timeLimit(OPERATION_TIMEOUT_MS),
      );
      // DeleteObjects answers 200 even when single keys fail, so the per-key errors must be checked.
      const failed = result.Errors ?? [];
      if (failed.length > 0) {
        throw new Error(
          `Object storage could not delete ${failed.length} of ${batch.length} objects (first: ${failed[0]?.Code ?? "unknown"})`,
        );
      }
    }
  }

  private createClient(endpoint: string | undefined): S3Client {
    return new S3Client({
      region: this.options.region,
      credentials: { accessKeyId: this.options.accessKeyId, secretAccessKey: this.options.secretAccessKey },
      forcePathStyle: this.options.forcePathStyle,
      // Older S3-compatible servers reject the checksum headers the SDK adds by default.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      // The socket limit also covers an answer that starts and then stops half way.
      requestHandler: { connectionTimeout: CONNECT_TIMEOUT_MS, socketTimeout: LONG_OPERATION_TIMEOUT_MS },
      ...(endpoint === undefined ? {} : { endpoint }),
    });
  }

  /** Ids of the multipart uploads in progress for exactly this key, oldest first. */
  private async findUploadIds(key: string): Promise<string[]> {
    const result = await this.client.send(new ListMultipartUploadsCommand({ Bucket: this.options.bucket, Prefix: key }), timeLimit(OPERATION_TIMEOUT_MS));
    return (result.Uploads ?? [])
      .filter(upload => upload.Key === key && upload.UploadId !== undefined)
      .sort((a, b) => (a.Initiated?.getTime() ?? 0) - (b.Initiated?.getTime() ?? 0))
      .map(upload => upload.UploadId as string);
  }

  /** An upload that is already gone is the goal, so it is not an error. */
  private async abortUpload(key: string, uploadId: string): Promise<void> {
    try {
      await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.options.bucket, Key: key, UploadId: uploadId }), timeLimit(OPERATION_TIMEOUT_MS));
    } catch (error) {
      if (!this.isNotFound(error)) throw error;
    }
  }

  // S3's names for "the listed parts do not match what storage has": a wrong ETag, parts out of
  // order, a part under the 5 MiB minimum, no multipart upload with this id, or a malformed part list.
  private static readonly REFUSED_PARTS_CODES = new Set([
    "InvalidPart",
    "InvalidPartOrder",
    "EntityTooSmall",
    "NoSuchUpload",
    "MalformedXML",
  ]);

  private isRefusedParts(error: S3ServiceException): boolean {
    return StorageExternalService.REFUSED_PARTS_CODES.has(error.name);
  }

  private isNotFound(error: unknown): boolean {
    return error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404;
  }
}
