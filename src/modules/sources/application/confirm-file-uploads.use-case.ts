import { SourceEntity } from "../../../domain/entities/source.entity.js";
import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import type { ISourcesRepository } from "../../../infrastructure/repositories/sources/sources.repository.interface.js";
import { NotFoundError } from "../../../shared/core/api-error.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { SourceFileMapper } from "../mappers/source-file.mapper.js";
import { SourceStorageKeyMapper } from "../mappers/source-storage-key.mapper.js";
import {
  ConfirmFileUploadsResponseDto,
  type ConfirmFileRequest,
  type ConfirmFileUploadsRequestDto,
} from "./dtos/confirm-file-uploads.dto.js";

type FileOutcome =
  | { source: SourceEntity; error: null; retryable: false }
  /** retryable: the file is still in temporary storage, so the same upload can be confirmed again. */
  | { source: null; error: string; retryable: boolean };

const NOT_FOUND_MESSAGE = "This upload was not found or has expired. Upload the file again.";
const TRY_AGAIN_MESSAGE = "Could not add the file - please try again.";

/** Confirming the same upload again, also at the same moment, always gives the same single source. */
export class ConfirmFileUploadsUseCase {
  constructor(
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly sources: ISourcesRepository,
    private readonly storage: IStorageExternalService,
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
    const results: { uploadId: string; source: SourceEntity | null; error: string | null; retryable: boolean }[] = [];
    // Checked once, when the first file needs storage: with storage down, every file would wait for its time limit.
    let storageAvailable: boolean | undefined;
    for (const file of dto.files) {
      const fileContext = { ...context, uploadId: file.uploadId };
      // The answer to an earlier confirm can be lost on its way to the browser, which then asks again.
      // The source already exists in that case, and it is the right answer even when storage is down.
      const existing = await this.sources.findByIdInKnowledgeBase(file.uploadId, knowledgeBase.id);
      let outcome: FileOutcome;
      if (existing) {
        this.logger.info("File upload was already confirmed", fileContext);
        outcome = this.added(existing);
      } else {
        storageAvailable ??= await this.isStorageAvailable(context);
        outcome = storageAvailable
          ? await this.confirmFile(knowledgeBase.id, file, fileContext)
          : { source: null, error: TRY_AGAIN_MESSAGE, retryable: true };
      }
      results.push({ uploadId: file.uploadId, ...outcome });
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
    context: Record<string, unknown>,
  ): Promise<FileOutcome> {
    const fileName = SourceFileMapper.cleanFileName(file.name);
    if (fileName === null) return this.refused("The file needs a name.");
    const kind = SourceFileMapper.fromFileName(fileName);
    if (kind === null) {
      return this.refused(`This file type is not supported. Upload a ${SourceFileMapper.ACCEPTED_DESCRIPTION} file.`);
    }

    // The temporary key is built here from the knowledge base and the upload id, never taken from the
    // caller, so a file can only be confirmed into the knowledge base it was uploaded for.
    const temporaryKey = SourceStorageKeyMapper.temporary(knowledgeBaseId, file.uploadId);

    let start: Buffer;
    let sizeBytes: number;
    try {
      const info = await this.storage.head(temporaryKey);
      if (info === null) return await this.addedMeanwhile(file.uploadId, knowledgeBaseId, this.refused(NOT_FOUND_MESSAGE));
      sizeBytes = info.sizeBytes;
      if (sizeBytes === 0) return await this.reject(temporaryKey, "The file is empty.", context);
      if (sizeBytes > this.maxFileBytes) {
        const limit = Math.floor(this.maxFileBytes / (1024 * 1024));
        return await this.reject(temporaryKey, `The file is too large. The limit is ${limit} MB.`, context);
      }
      start = await this.storage.readStart(temporaryKey, SourceFileMapper.CONTENT_PROBE_BYTES);
    } catch (error) {
      this.logger.error("Uploaded file could not be checked", error, context);
      return await this.addedMeanwhile(file.uploadId, knowledgeBaseId, this.failed());
    }

    if (!SourceFileMapper.contentMatches(kind, start)) {
      return await this.reject(
        temporaryKey,
        `This file's content does not match its type. Upload a valid ${SourceFileMapper.ACCEPTED_DESCRIPTION} file.`,
        context,
      );
    }

    // The source takes the id of its upload. The primary key then guarantees that one upload can never
    // become two sources, and a second confirm finds the first one by that id.
    const storageKey = SourceStorageKeyMapper.permanent(knowledgeBaseId, file.uploadId);
    const source = SourceEntity.create({
      id: file.uploadId,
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
      this.logger.error("Uploaded file could not be moved to its permanent place", error, context);
      return await this.addedMeanwhile(file.uploadId, knowledgeBaseId, this.failed());
    }

    // Storage and the database cannot share a transaction. If no row points to the copy, it is removed.
    // The check for a row comes first: another confirm of this upload, or this insert when only its
    // answer was lost, may have saved the source, and then the copy is that source's file.
    let created = false;
    try {
      created = await this.sources.createIfAbsent(source);
    } catch (error) {
      this.logger.error("Source creation failed after the file was copied", error, context);
    }
    if (!created) {
      const saved = await this.addedMeanwhile(file.uploadId, knowledgeBaseId, this.failed());
      if (saved.source === null) {
        await this.removeQuietly([storageKey], "Orphaned source file could not be removed", { ...context, storageKey });
      }
      return saved;
    }

    // The source exists now. A temporary file that cannot be removed is deleted by the storage lifecycle rule.
    await this.removeQuietly([temporaryKey], "Temporary upload could not be removed", { ...context, temporaryKey });

    this.logger.info("File source created", { ...context, sourceId: source.id, type: source.type, sizeBytes });
    return this.added(source);
  }

  /** The source, when another confirm of the same upload saved it while this one was busy. Otherwise the given outcome. */
  private async addedMeanwhile(uploadId: string, knowledgeBaseId: string, otherwise: FileOutcome): Promise<FileOutcome> {
    const source = await this.sources.findByIdInKnowledgeBase(uploadId, knowledgeBaseId);
    return source ? this.added(source) : otherwise;
  }

  private async isStorageAvailable(context: Record<string, unknown>): Promise<boolean> {
    try {
      await this.storage.checkAvailable();
      return true;
    } catch (error) {
      this.logger.error("Files could not be added because storage is not available", error, context);
      return false;
    }
  }

  private added(source: SourceEntity): FileOutcome {
    return { source, error: null, retryable: false };
  }

  /** A temporary problem: the file is still in storage and the same upload can be confirmed again. */
  private failed(): FileOutcome {
    return { source: null, error: TRY_AGAIN_MESSAGE, retryable: true };
  }

  /** Confirming this upload again cannot help. */
  private refused(error: string): FileOutcome {
    return { source: null, error, retryable: false };
  }

  /** A file that can never become a source is deleted, and the user is told why. */
  private async reject(temporaryKey: string, message: string, context: Record<string, unknown>): Promise<FileOutcome> {
    await this.removeQuietly([temporaryKey], "Rejected upload could not be removed", { ...context, temporaryKey });
    return this.refused(message);
  }

  private async removeQuietly(keys: readonly string[], message: string, context: Record<string, unknown>): Promise<void> {
    try {
      await this.storage.deleteMany(keys);
    } catch (error) {
      this.logger.error(message, error, context);
    }
  }
}
