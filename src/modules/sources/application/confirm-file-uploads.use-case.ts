import { SourceEntity } from "../../../domain/entities/source.entity.js";
import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import type { ISourcesRepository } from "../../../infrastructure/repositories/sources/sources.repository.interface.js";
import { NotFoundError } from "../../../shared/core/api-error.js";
import type { IIdService } from "../../../shared/services/id/id.service.interface.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { SourceFileMapper } from "../mappers/source-file.mapper.js";
import { SourceStorageKeyMapper } from "../mappers/source-storage-key.mapper.js";
import {
  ConfirmFileUploadsResponseDto,
  type ConfirmFileRequest,
  type ConfirmFileUploadsRequestDto,
} from "./dtos/confirm-file-uploads.dto.js";

type FileOutcome = { source: SourceEntity; error: null } | { source: null; error: string };

const NOT_FOUND_MESSAGE = "This upload was not found or has expired. Upload the file again.";
const TRY_AGAIN_MESSAGE = "Could not add the file - please try again.";

export class ConfirmFileUploadsUseCase {
  constructor(
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly sources: ISourcesRepository,
    private readonly storage: IStorageExternalService,
    private readonly ids: IIdService,
    private readonly logger: ILoggerService,
    private readonly maxFileBytes: number,
  ) {}

  async execute(dto: ConfirmFileUploadsRequestDto): Promise<ConfirmFileUploadsResponseDto> {
    // Knowledge bases of other users look exactly like missing ones, so ids cannot be probed.
    const knowledgeBase = await this.knowledgeBases.findByIdInWorkspaceOfOwner(
      dto.knowledgeBaseId,
      dto.workspaceId,
      dto.userId,
    );
    if (!knowledgeBase) throw new NotFoundError("Knowledge base not found");

    const context = { knowledgeBaseId: knowledgeBase.id, workspaceId: dto.workspaceId, userId: dto.userId };

    // Every file has its own outcome, so one bad file does not stop the others.
    const results: { uploadId: string; source: SourceEntity | null; error: string | null }[] = [];
    for (const file of dto.files) {
      const outcome = await this.confirmFile(knowledgeBase.id, file, context);
      results.push({ uploadId: file.uploadId, source: outcome.source, error: outcome.error });
    }

    this.logger.info("File uploads confirmed", {
      ...context,
      requested: dto.files.length,
      added: results.filter(result => result.source !== null).length,
    });
    return ConfirmFileUploadsResponseDto.toResponse(results);
  }

  private async confirmFile(
    knowledgeBaseId: string,
    file: ConfirmFileRequest,
    baseContext: Record<string, unknown>,
  ): Promise<FileOutcome> {
    const context = { ...baseContext, uploadId: file.uploadId };

    const fileName = SourceFileMapper.cleanFileName(file.name);
    if (fileName === null) return { source: null, error: "The file needs a name." };
    const kind = SourceFileMapper.fromFileName(fileName);
    if (kind === null) {
      return {
        source: null,
        error: `This file type is not supported. Upload a ${SourceFileMapper.ACCEPTED_DESCRIPTION} file.`,
      };
    }

    // The temporary key is built here from the knowledge base and the upload id, never taken from the
    // caller, so a file can only be confirmed into the knowledge base it was uploaded for.
    const temporaryKey = SourceStorageKeyMapper.temporary(knowledgeBaseId, file.uploadId);

    let start: Buffer;
    let sizeBytes: number;
    try {
      const info = await this.storage.head(temporaryKey);
      if (info === null) return { source: null, error: NOT_FOUND_MESSAGE };
      sizeBytes = info.sizeBytes;
      if (sizeBytes === 0) return await this.reject(temporaryKey, "The file is empty.", context);
      if (sizeBytes > this.maxFileBytes) {
        const limit = Math.floor(this.maxFileBytes / (1024 * 1024));
        return await this.reject(temporaryKey, `The file is too large. The limit is ${limit} MB.`, context);
      }
      start = await this.storage.readStart(temporaryKey, SourceFileMapper.CONTENT_PROBE_BYTES);
    } catch (error) {
      this.logger.error("Uploaded file could not be checked", error, context);
      return { source: null, error: TRY_AGAIN_MESSAGE };
    }

    if (!SourceFileMapper.contentMatches(kind, start)) {
      return await this.reject(
        temporaryKey,
        `This file's content does not match its type. Upload a valid ${SourceFileMapper.ACCEPTED_DESCRIPTION} file.`,
        context,
      );
    }

    const sourceId = this.ids.generate();
    const storageKey = SourceStorageKeyMapper.permanent(knowledgeBaseId, sourceId);
    const source = SourceEntity.create({
      id: sourceId,
      knowledgeBaseId,
      type: kind.type,
      name: fileName,
      storageKey,
      sizeBytes,
      contentType: kind.contentType,
    });

    // The temporary file stays until the source is saved, so a failure here can be retried.
    try {
      await this.storage.copy(temporaryKey, storageKey, kind.contentType);
    } catch (error) {
      this.logger.error("Uploaded file could not be moved to its permanent place", error, { ...context, sourceId });
      return { source: null, error: TRY_AGAIN_MESSAGE };
    }

    // Storage and the database cannot share a transaction. If the row is not saved, the copy is
    // removed so nothing is left behind that no source points to.
    try {
      await this.sources.create(source);
    } catch (error) {
      this.logger.error("Source creation failed after the file was copied", error, { ...context, sourceId });
      await this.removeQuietly([storageKey], "Orphaned source file could not be removed", { ...context, storageKey });
      return { source: null, error: TRY_AGAIN_MESSAGE };
    }

    // The source exists now. A temporary file that cannot be removed is deleted by the storage lifecycle rule.
    await this.removeQuietly([temporaryKey], "Temporary upload could not be removed", { ...context, temporaryKey });

    this.logger.info("File source created", { ...context, sourceId, type: source.type, sizeBytes });
    return { source, error: null };
  }

  /** A file that can never become a source is deleted, and the user is told why. */
  private async reject(temporaryKey: string, message: string, context: Record<string, unknown>): Promise<FileOutcome> {
    await this.removeQuietly([temporaryKey], "Rejected upload could not be removed", { ...context, temporaryKey });
    return { source: null, error: message };
  }

  private async removeQuietly(keys: readonly string[], message: string, context: Record<string, unknown>): Promise<void> {
    try {
      await this.storage.deleteMany(keys);
    } catch (error) {
      this.logger.error(message, error, context);
    }
  }
}
