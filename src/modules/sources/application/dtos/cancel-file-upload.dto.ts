import type { Request } from "express";

export class CancelFileUploadRequestDto {
  readonly userId: string;
  readonly workspaceId: string;
  readonly knowledgeBaseId: string;
  readonly uploadId: string;

  private constructor(props: { userId: string; workspaceId: string; knowledgeBaseId: string; uploadId: string }) {
    this.userId = props.userId;
    this.workspaceId = props.workspaceId;
    this.knowledgeBaseId = props.knowledgeBaseId;
    this.uploadId = props.uploadId;
  }

  static fromRequest(req: Request): CancelFileUploadRequestDto {
    const userId = req.user?.userId;
    if (userId === undefined) throw new Error("Authenticated user is missing from the request");
    // The params have already been validated by cancelFileUploadParamsSchema.
    const params = req.params as { workspaceId: string; knowledgeBaseId: string; uploadId: string };
    return new CancelFileUploadRequestDto({
      userId,
      workspaceId: params.workspaceId,
      knowledgeBaseId: params.knowledgeBaseId,
      uploadId: params.uploadId,
    });
  }
}

export class CancelFileUploadResponseDto {
  readonly uploadId: string;

  private constructor(props: { uploadId: string }) {
    this.uploadId = props.uploadId;
  }

  static toResponse(upload: { uploadId: string }): CancelFileUploadResponseDto {
    return new CancelFileUploadResponseDto({ uploadId: upload.uploadId });
  }
}
