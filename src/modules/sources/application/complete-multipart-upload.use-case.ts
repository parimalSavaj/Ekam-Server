import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import { InternalError, NotFoundError, ValidationError } from "../../../shared/core/api-error.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { SourceStorageKeyMapper } from "../mappers/source-storage-key.mapper.js";
import {
  CompleteMultipartUploadResponseDto,
  type CompleteMultipartUploadRequestDto,
} from "./dtos/complete-multipart-upload.dto.js";

export class CompleteMultipartUploadUseCase {
  constructor(
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly storage: IStorageExternalService,
    private readonly logger: ILoggerService,
  ) {}

  async execute(dto: CompleteMultipartUploadRequestDto): Promise<CompleteMultipartUploadResponseDto> {
    // Knowledge bases of other users look exactly like missing ones, so ids cannot be probed.
    const knowledgeBase = await this.knowledgeBases.findByIdInWorkspaceOfOwner(
      dto.knowledgeBaseId,
      dto.workspaceId,
      dto.userId,
    );
    if (!knowledgeBase) throw new NotFoundError("Knowledge base not found");

    const context = {
      uploadId: dto.uploadId,
      knowledgeBaseId: dto.knowledgeBaseId,
      workspaceId: dto.workspaceId,
      userId: dto.userId,
      parts: dto.parts.length,
    };

    // The key is built here from the knowledge base and the upload id, never taken from the caller.
    // Joining the parts only makes the file appear in temporary storage. It still has to be
    // confirmed, and the confirm step checks its size and content like any other upload.
    let completed: boolean;
    try {
      completed = await this.storage.completeMultipartUpload(
        SourceStorageKeyMapper.temporary(knowledgeBase.id, dto.uploadId),
        dto.parts,
      );
    } catch (error) {
      this.logger.error("Multipart upload could not be completed", error, context);
      throw new InternalError("Could not finish the upload - please try again");
    }
    if (!completed) {
      this.logger.info("Multipart upload was refused", context);
      throw new ValidationError("The upload could not be completed. Upload the file again.");
    }

    this.logger.info("Multipart upload completed", context);
    return CompleteMultipartUploadResponseDto.toResponse({ uploadId: dto.uploadId });
  }
}
