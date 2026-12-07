import type { Request } from "express";

export type CompletedPartRequest = {
  partNumber: number;
  etag: string;
};

export class CompleteMultipartUploadRequestDto {
  readonly userId: string;
  readonly workspaceId: string;
  readonly knowledgeBaseId: string;
  readonly uploadId: string;
  readonly parts: readonly CompletedPartRequest[];

  private constructor(props: {
    userId: string;
    workspaceId: string;
    knowledgeBaseId: string;
    uploadId: string;
    parts: readonly CompletedPartRequest[];
  }) {
    this.userId = props.userId;
    this.workspaceId = props.workspaceId;
    this.knowledgeBaseId = props.knowledgeBaseId;
    this.uploadId = props.uploadId;
    this.parts = props.parts;
  }

  static fromRequest(req: Request): CompleteMultipartUploadRequestDto {
    const userId = req.user?.userId;
    if (userId === undefined) throw new Error("Authenticated user is missing from the request");
    // The params and the body have already been validated by the schemas of this route.
    const params = req.params as { workspaceId: string; knowledgeBaseId: string; uploadId: string };
    const body = req.body as { parts: readonly CompletedPartRequest[] };
    return new CompleteMultipartUploadRequestDto({
      userId,
      workspaceId: params.workspaceId,
      knowledgeBaseId: params.knowledgeBaseId,
      uploadId: params.uploadId,
      parts: body.parts.map(part => ({ partNumber: part.partNumber, etag: part.etag })),
    });
  }
}

export class CompleteMultipartUploadResponseDto {
  readonly uploadId: string;

  private constructor(props: { uploadId: string }) {
    this.uploadId = props.uploadId;
  }

  static toResponse(upload: { uploadId: string }): CompleteMultipartUploadResponseDto {
    return new CompleteMultipartUploadResponseDto({ uploadId: upload.uploadId });
  }
}
