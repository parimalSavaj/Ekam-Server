import { MAX_MULTIPART_PARTS } from "../../../infrastructure/external-services/storage/storage.types.js";
import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import { InternalError, NotFoundError } from "../../../shared/core/api-error.js";
import type { IIdService } from "../../../shared/services/id/id.service.interface.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { SourceFileMapper } from "../mappers/source-file.mapper.js";
import { SourceStorageKeyMapper } from "../mappers/source-storage-key.mapper.js";
import {
  CreateUploadUrlsResponseDto,
  type CreateUploadUrlsRequestDto,
  type UploadUrlFileRequest,
  type UploadUrlFileResult,
} from "./dtos/create-upload-urls.dto.js";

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
    private readonly storage: IStorageExternalService,
    private readonly ids: IIdService,
    private readonly logger: ILoggerService,
    private readonly maxFileBytes: number,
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

    // No database row is created here. The file only exists in temporary storage until the user
    // confirms it, and storage deletes it by itself when it is never confirmed.
    const results: UploadUrlFileResult[] = [];
    // Keys of multipart uploads already started in this request. If a later file in the same batch
    // fails, these are aborted too, so they do not sit in storage until the lifecycle rule or an
    // abandoned-upload rule clears them.
    const startedMultipartKeys: string[] = [];
    try {
      for (const file of dto.files) {
        const checked = this.check(file);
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
            maxBytes: this.maxFileBytes,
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
    if (file.sizeBytes > this.maxFileBytes) {
      return { error: `The file is too large. The limit is ${Math.floor(this.maxFileBytes / (1024 * 1024))} MB.` };
    }
    return { contentType: kind.contentType };
  }
}
