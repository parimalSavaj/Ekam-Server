import {
  AbortMultipartUploadCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  type MultipartUpload,
  NotFound,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { inject } from "vitest";

/**
 * Direct access to the temporary storage, next to the app. Tests use it to check which files really exist,
 * to put a file where the app expects one, and to delete the files a seed made. Never used by the app itself.
 */
export class TestStorage {
  private readonly bucket: string;
  private readonly client: S3Client;

  constructor() {
    const options = inject("storageOptions");
    this.bucket = options.bucket;
    this.client = new S3Client({
      region: options.region,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
      forcePathStyle: options.forcePathStyle,
      ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
    });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (error) {
      if (error instanceof NotFound) return false;
      throw error;
    }
  }

  async put(key: string, body: Buffer, contentType = "application/octet-stream"): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  /** The keys of all files that start with this prefix. */
  async keys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      keys.push(...(page.Contents ?? []).flatMap(object => (object.Key === undefined ? [] : [object.Key])));
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token !== undefined);
    return keys;
  }

  /** How many big files are still arriving in parts under this prefix. */
  async multipartUploads(prefix: string): Promise<number> {
    return (await this.unfinishedUploads(prefix)).length;
  }

  /** Deletes every file under this prefix, and cancels the big files still arriving in parts there. */
  async deletePrefix(prefix: string): Promise<void> {
    await Promise.all(
      (await this.unfinishedUploads(prefix)).map(upload =>
        this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: upload.Key, UploadId: upload.UploadId }))),
    );
    const keys = await this.keys(prefix);
    for (let start = 0; start < keys.length; start += 1000) {
      await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: keys.slice(start, start + 1000).map(key => ({ Key: key })), Quiet: true },
        }),
      );
    }
  }

  /**
   * Silo (like MinIO) finds unfinished uploads only by their exact key or with no prefix at all, never by a
   * folder prefix. So all of them are listed and filtered here. The test bucket holds few, so one page is enough.
   */
  private async unfinishedUploads(prefix: string): Promise<MultipartUpload[]> {
    const answer = await this.client.send(new ListMultipartUploadsCommand({ Bucket: this.bucket }));
    return (answer.Uploads ?? []).filter(upload => upload.Key?.startsWith(prefix));
  }

  close(): void {
    this.client.destroy();
  }
}
