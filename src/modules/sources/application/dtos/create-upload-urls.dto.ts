import type { Request } from "express";

export type UploadUrlFileRequest = {
  name: string;
  sizeBytes: number;
};

/** A small file is sent in one request: a multipart form with these fields first and the file last. */
export type SingleUpload = {
  kind: "single";
  uploadId: string;
  url: string;
  fields: Record<string, string>;
};

/** A big file is cut into parts of partSizeBytes (the last one can be shorter), and each part is sent with PUT. */
export type MultipartUpload = {
  kind: "multipart";
  uploadId: string;
  partSizeBytes: number;
  parts: { partNumber: number; url: string }[];
};

export type UploadUrlFileResult = {
  /** The name as it was sent, so the caller can match the answer to its file. */
  name: string;
  /** Where and how to upload the file. Null when the file was rejected. */
  upload: SingleUpload | MultipartUpload | null;
  /** Why the file was rejected. Null when it can be uploaded. */
  error: string | null;
};

export class CreateUploadUrlsRequestDto {
  readonly userId: string;
  readonly workspaceId: string;
  readonly knowledgeBaseId: string;
  readonly files: readonly UploadUrlFileRequest[];

  private constructor(props: {
    userId: string;
    workspaceId: string;
    knowledgeBaseId: string;
    files: readonly UploadUrlFileRequest[];
  }) {
    this.userId = props.userId;
    this.workspaceId = props.workspaceId;
    this.knowledgeBaseId = props.knowledgeBaseId;
    this.files = props.files;
  }

  static fromRequest(req: Request): CreateUploadUrlsRequestDto {
    const userId = req.user?.userId;
    if (userId === undefined) throw new Error("Authenticated user is missing from the request");
    // The params and the body have already been validated by the schemas of this route.
    const params = req.params as { workspaceId: string; knowledgeBaseId: string };
    const body = req.body as { files: readonly UploadUrlFileRequest[] };
    return new CreateUploadUrlsRequestDto({
      userId,
      workspaceId: params.workspaceId,
      knowledgeBaseId: params.knowledgeBaseId,
      files: body.files.map(file => ({ name: file.name, sizeBytes: file.sizeBytes })),
    });
  }
}

export class CreateUploadUrlsResponseDto {
  /** One entry per requested file, in the order they were sent. */
  readonly files: readonly UploadUrlFileResult[];

  private constructor(props: { files: readonly UploadUrlFileResult[] }) {
    this.files = props.files;
  }

  static toResponse(results: readonly UploadUrlFileResult[]): CreateUploadUrlsResponseDto {
    return new CreateUploadUrlsResponseDto({
      files: results.map(result => ({
        name: result.name,
        upload: CreateUploadUrlsResponseDto.copyUpload(result.upload),
        error: result.error,
      })),
    });
  }

  private static copyUpload(upload: SingleUpload | MultipartUpload | null): SingleUpload | MultipartUpload | null {
    if (upload === null) return null;
    if (upload.kind === "single") {
      return { kind: "single", uploadId: upload.uploadId, url: upload.url, fields: { ...upload.fields } };
    }
    return {
      kind: "multipart",
      uploadId: upload.uploadId,
      partSizeBytes: upload.partSizeBytes,
      parts: upload.parts.map(part => ({ partNumber: part.partNumber, url: part.url })),
    };
  }
}
