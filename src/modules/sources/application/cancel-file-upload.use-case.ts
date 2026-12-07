import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import { InternalError, NotFoundError } from "../../../shared/core/api-error.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { SourceStorageKeyMapper } from "../mappers/source-storage-key.mapper.js";
import { CancelFileUploadResponseDto, type CancelFileUploadRequestDto } from "./dtos/cancel-file-upload.dto.js";

export class CancelFileUploadUseCase {
  constructor(
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly storage: IStorageExternalService,
    private readonly logger: ILoggerService,
  ) {}

  async execute(dto: CancelFileUploadRequestDto): Promise<CancelFileUploadResponseDto> {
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
    };

    // Deleting a file that is not there is not an error, so cancelling twice, or after the file
    // expired, still succeeds. A big file may still be arriving in parts: those are cancelled first,
    // so their parts do not stay in storage, and then the joined file (if any) is deleted.
    const key = SourceStorageKeyMapper.temporary(knowledgeBase.id, dto.uploadId);
    try {
      await this.storage.abortMultipartUploads(key);
      await this.storage.deleteMany([key]);
    } catch (error) {
      this.logger.error("Upload could not be cancelled", error, context);
      throw new InternalError("Could not cancel the upload - please try again");
    }

    this.logger.info("File upload cancelled", context);
    return CancelFileUploadResponseDto.toResponse({ uploadId: dto.uploadId });
  }
}
