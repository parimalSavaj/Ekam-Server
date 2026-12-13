import type { Request } from "express";
import type { SourceStatus } from "../../../../domain/enums/source-status.enum.js";
import type { SourceType } from "../../../../domain/enums/source-type.enum.js";

export type ConfirmFileRequest = {
  uploadId: string;
  name: string;
};

/** The source created from a confirmed file. */
type ConfirmedSource = {
  id: string;
  knowledgeBaseId: string;
  type: SourceType;
  name: string;
  url: string | null;
  sizeBytes: number | null;
  contentType: string | null;
  status: SourceStatus;
  createdAt: string;
  updatedAt: string;
};

export type ConfirmFileResult = {
  uploadId: string;
  /** The source made from this upload, now or by an earlier confirm. Null when the file could not be added. */
  source: ConfirmedSource | null;
  /** Why the file could not be added. Null when it was added. */
  error: string | null;
  /** True when the file is still in temporary storage, so the same upload can be confirmed again. */
  retryable: boolean;
};

export class ConfirmFileUploadsRequestDto {
  readonly userId: string;
  readonly workspaceId: string;
  readonly knowledgeBaseId: string;
  readonly files: readonly ConfirmFileRequest[];

  private constructor(props: {
    userId: string;
    workspaceId: string;
    knowledgeBaseId: string;
    files: readonly ConfirmFileRequest[];
  }) {
    this.userId = props.userId;
    this.workspaceId = props.workspaceId;
    this.knowledgeBaseId = props.knowledgeBaseId;
    this.files = props.files;
  }

  static fromRequest(req: Request): ConfirmFileUploadsRequestDto {
    const userId = req.user?.userId;
    if (userId === undefined) throw new Error("Authenticated user is missing from the request");
    // The params and the body have already been validated by the schemas of this route.
    const params = req.params as { workspaceId: string; knowledgeBaseId: string };
    const body = req.body as { files: readonly ConfirmFileRequest[] };
    return new ConfirmFileUploadsRequestDto({
      userId,
      workspaceId: params.workspaceId,
      knowledgeBaseId: params.knowledgeBaseId,
      files: body.files.map(file => ({ uploadId: file.uploadId, name: file.name })),
    });
  }
}

export class ConfirmFileUploadsResponseDto {
  /** One entry per confirmed file, in the order they were sent. */
  readonly files: readonly ConfirmFileResult[];

  private constructor(props: { files: readonly ConfirmFileResult[] }) {
    this.files = props.files;
  }

  static toResponse(
    results: readonly {
      uploadId: string;
      source: {
        id: string;
        knowledgeBaseId: string;
        type: SourceType;
        name: string;
        url: string | null;
        sizeBytes: number | null;
        contentType: string | null;
        status: SourceStatus;
        createdAt: Date;
        updatedAt: Date;
      } | null;
      error: string | null;
      retryable: boolean;
    }[],
  ): ConfirmFileUploadsResponseDto {
    return new ConfirmFileUploadsResponseDto({
      files: results.map(result => ({
        uploadId: result.uploadId,
        source:
          result.source === null
            ? null
            : {
                id: result.source.id,
                knowledgeBaseId: result.source.knowledgeBaseId,
                type: result.source.type,
                name: result.source.name,
                url: result.source.url,
                sizeBytes: result.source.sizeBytes,
                contentType: result.source.contentType,
                status: result.source.status,
                createdAt: result.source.createdAt.toISOString(),
                updatedAt: result.source.updatedAt.toISOString(),
              },
        error: result.error,
        retryable: result.retryable,
      })),
    });
  }
}
