import { MAX_MULTIPART_PARTS } from "../../../infrastructure/external-services/storage/storage.types.js";
import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { ISourcesRepository } from "../../../infrastructure/repositories/sources/sources.repository.interface.js";
import type { IUploadLinkLimitsRepository } from "../../../infrastructure/repositories/upload-link-limits/upload-link-limits.repository.interface.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import { ConflictError, InternalError, NotFoundError, ServiceUnavailableError, TooManyRequestsError } from "../../../shared/core/api-error.js";
import type { IIdService } from "../../../shared/services/id/id.service.interface.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import type { UploadLimits } from "../types/upload-limits.types.js";
import { SourceFileMapper } from "../mappers/source-file.mapper.js";
import { SourceStorageKeyMapper } from "../mappers/source-storage-key.mapper.js";
import {
  CreateUploadUrlsResponseDto,
  type CreateUploadUrlsRequestDto,
  type UploadUrlFileRequest,
  type UploadUrlFileResult,
} from "./dtos/create-upload-urls.dto.js";

/** Requests for links are counted per user over the last this many seconds. */
const LIMIT_WINDOW_SECONDS = 60;
/** How long the link of a small file works. A file that is not sent in this time has to be requested again. */
const SINGLE_LINK_SECONDS = 15 * 60;
/** Parts of a big file are sent over a longer time, and a failed part is tried again with the same link. */
const MULTIPART_LINK_SECONDS = 60 * 60;

/**
 * Files up to this size are sent in one request. Bigger files are cut into parts of at least this size,
 * which is above the 5 MiB minimum that storage requires for every part except the last.
 */
const MIN_PART_BYTES = 8 * 1024 * 1024;

export class CreateUploadUrlsUseCase {
  constructor(
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly sources: ISourcesRepository,
    private readonly uploadLinkLimits: IUploadLinkLimitsRepository,
    private readonly storage: IStorageExternalService,
    private readonly ids: IIdService,
    private readonly logger: ILoggerService,
    private readonly limits: UploadLimits,
    private readonly maxSourcesPerKnowledgeBase: number,
  ) {}

  async execute(dto: CreateUploadUrlsRequestDto): Promise<CreateUploadUrlsResponseDto> {
    // Knowledge bases of other users look exactly like missing ones, so ids cannot be probed.
    const knowledgeBase = await this.knowledgeBases.findByIdInWorkspaceOfOwner(
      dto.knowledgeBaseId,
      dto.workspaceId,
      dto.userId,
    );
    if (!knowledgeBase) throw new NotFoundError("Knowledge base not found");

    const context = { knowledgeBaseId: dto.knowledgeBaseId, workspaceId: dto.workspaceId, userId: dto.userId };

    let allowed: boolean;
    try {
      allowed = await this.uploadLinkLimits.tryRecordRequest(
        dto.userId,
        LIMIT_WINDOW_SECONDS,
        this.limits.maxLinkRequestsPerMinute,
      );
    } catch (error) {
      this.logger.error("Upload link request could not be counted", error, context);
      throw new InternalError("Could not prepare the upload - please try again");
    }
    if (!allowed) {
      this.logger.info("Upload link limit reached", { ...context, limit: this.limits.maxLinkRequestsPerMinute });
      throw new TooManyRequestsError("You are adding files too quickly. Wait a minute and try again.");
    }

    // Told before the upload, so nobody sends files that cannot be added. Confirm enforces the limit.
    if ((await this.sources.countByKnowledgeBaseId(knowledgeBase.id)) >= this.maxSourcesPerKnowledgeBase) {
      this.logger.info("Source limit reached", { ...context, limit: this.maxSourcesPerKnowledgeBase });
      throw new ConflictError(
        `This knowledge base is full (${this.maxSourcesPerKnowledgeBase} sources). Delete one to add another.`,
      );
    }

    // A link can be signed while storage is down, so storage is checked first. Otherwise the user would
    // only find out after trying to send the file.
    const checks = dto.files.map(file => ({ file, checked: this.check(file) }));
    if (checks.some(({ checked }) => !("error" in checked))) {
      try {
        await this.storage.checkAvailable();
      } catch (error) {
        this.logger.error("Upload refused because storage is not available", error, context);
        throw new ServiceUnavailableError("File storage is not available right now. Please try again in a moment.");
      }
    }

    // No database row is created here. The file only exists in temporary storage until the user
    // confirms it, and storage deletes it by itself when it is never confirmed.
    const results: UploadUrlFileResult[] = [];
    // Keys of multipart uploads already started in this request. If a later file in the same batch
    // fails, these are aborted too, so they do not sit in storage until the lifecycle rule or an
    // abandoned-upload rule clears them.
    const startedMultipartKeys: string[] = [];
    try {
      for (const { file, checked } of checks) {
        if ("error" in checked) {
          results.push({ name: file.name, upload: null, error: checked.error });
          continue;
        }

        const uploadId = this.ids.generate();
        const key = SourceStorageKeyMapper.temporary(knowledgeBase.id, uploadId);
        if (file.sizeBytes <= MIN_PART_BYTES) {
          const link = await this.storage.createUploadUrl({
            key,
            contentType: checked.contentType,
            maxBytes: this.limits.maxFileBytes,
            expiresInSeconds: SINGLE_LINK_SECONDS,
          });
          results.push({
            name: file.name,
            upload: { kind: "single", uploadId, url: link.url, fields: link.fields },
            error: null,
          });
        } else {
          const partSizesBytes = this.partSizes(file.sizeBytes);
          startedMultipartKeys.push(key);
          const urls = await this.storage.startMultipartUpload({
            key,
            contentType: checked.contentType,
            partSizesBytes,
            expiresInSeconds: MULTIPART_LINK_SECONDS,
          });
          results.push({
            name: file.name,
            upload: {
              kind: "multipart",
              uploadId,
              partSizeBytes: partSizesBytes[0] ?? 0,
              parts: urls.map((url, index) => ({ partNumber: index + 1, url })),
            },
            error: null,
          });
        }
      }
    } catch (error) {
      this.logger.error("Upload link could not be created", error, context);
      await Promise.allSettled(startedMultipartKeys.map(key => this.storage.abortMultipartUploads(key)));
      throw new InternalError("Could not prepare the upload - please try again");
    }

    this.logger.info("Upload links created", {
      ...context,
      requested: dto.files.length,
      created: results.filter(result => result.upload !== null).length,
      multipart: results.filter(result => result.upload?.kind === "multipart").length,
    });
    return CreateUploadUrlsResponseDto.toResponse(results);
  }

  /**
   * Splits a file into parts of at least MIN_PART_BYTES, at most MAX_MULTIPART_PARTS of them. The
   * last part carries the remainder, which can be smaller than the others but never larger.
   */
  private partSizes(sizeBytes: number): number[] {
    const partSizeBytes = Math.max(MIN_PART_BYTES, Math.ceil(sizeBytes / MAX_MULTIPART_PARTS));
    const fullParts = Math.floor(sizeBytes / partSizeBytes);
    const remainder = sizeBytes - fullParts * partSizeBytes;
    const sizes = new Array(fullParts).fill(partSizeBytes);
    if (remainder > 0) sizes.push(remainder);
    return sizes;
  }

  /** Checks what is known before the upload: allowed type and size. The content is checked at confirm. */
  private check(file: UploadUrlFileRequest): { contentType: string } | { error: string } {
    const fileName = SourceFileMapper.cleanFileName(file.name);
    if (fileName === null) return { error: "The file needs a name." };
    const kind = SourceFileMapper.fromFileName(fileName);
    if (kind === null) {
      return { error: `This file type is not supported. Upload a ${SourceFileMapper.ACCEPTED_DESCRIPTION} file.` };
    }
    if (file.sizeBytes === 0) return { error: "The file is empty." };
    if (file.sizeBytes > this.limits.maxFileBytes) {
      return { error: `The file is too large. The limit is ${Math.floor(this.limits.maxFileBytes / (1024 * 1024))} MB.` };
    }
    return { contentType: kind.contentType };
  }
}
