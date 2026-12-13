import { SourceEntity } from "../../../domain/entities/source.entity.js";
import { SourceType } from "../../../domain/enums/source-type.enum.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import type { ISourcesRepository } from "../../../infrastructure/repositories/sources/sources.repository.interface.js";
import { ConflictError, InternalError, NotFoundError, ValidationError } from "../../../shared/core/api-error.js";
import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { IIdService } from "../../../shared/services/id/id.service.interface.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { WebPageAddressMapper } from "../mappers/web-page-address.mapper.js";
import {
  CreateWebPageSourceResponseDto,
  type CreateWebPageSourceRequestDto,
} from "./dtos/create-web-page-source.dto.js";

export class CreateWebPageSourceUseCase {
  constructor(
    private readonly db: IDatabaseService,
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly sources: ISourcesRepository,
    private readonly ids: IIdService,
    private readonly logger: ILoggerService,
    private readonly maxSourcesPerKnowledgeBase: number,
  ) {}

  async execute(dto: CreateWebPageSourceRequestDto): Promise<CreateWebPageSourceResponseDto> {
    // Knowledge bases of other users look exactly like missing ones, so ids cannot be probed.
    const knowledgeBase = await this.knowledgeBases.findByIdInWorkspaceOfOwner(
      dto.knowledgeBaseId,
      dto.workspaceId,
      dto.userId,
    );
    if (!knowledgeBase) throw new NotFoundError("Knowledge base not found");

    const context = { knowledgeBaseId: dto.knowledgeBaseId, workspaceId: dto.workspaceId, userId: dto.userId };

    // Refused early, so the user hears about it now. The pipeline must check again when it opens the page.
    if (!WebPageAddressMapper.isPublic(dto.url)) {
      this.logger.info("Web page with a private address refused", context);
      throw new ValidationError("This address is on a private network. Enter the address of a public web page.");
    }

    // Intake only stores the address. The page is fetched later by the processing pipeline.
    const source = SourceEntity.create({
      id: this.ids.generate(),
      knowledgeBaseId: knowledgeBase.id,
      type: SourceType.WEB_PAGE,
      name: dto.url,
      url: dto.url,
    });

    // The checks and the insert share a transaction, so requests sent at the same moment cannot pass them together.
    let result: "created" | "duplicate" | "full";
    try {
      result = await this.createIfAllowed(source, dto.url);
    } catch (error) {
      this.logger.error("Web page source creation failed", error, context);
      throw new InternalError("Could not add the web page - please try again");
    }
    if (result === "duplicate") {
      this.logger.info("Web page is already in the knowledge base", context);
      throw new ConflictError("This page is already in this knowledge base.");
    }
    if (result === "full") {
      this.logger.info("Source limit reached", { ...context, limit: this.maxSourcesPerKnowledgeBase });
      throw new ConflictError(
        `This knowledge base is full (${this.maxSourcesPerKnowledgeBase} sources). Delete one to add another.`,
      );
    }

    this.logger.info("Web page source created", { ...context, sourceId: source.id });
    return CreateWebPageSourceResponseDto.toResponse(source);
  }

  /** Saves the web page unless the same page is already there or the knowledge base is full. */
  private async createIfAllowed(source: SourceEntity, url: string): Promise<"created" | "duplicate" | "full"> {
    const client = await this.db.getClient();
    try {
      await client.query("BEGIN");
      const count = await this.sources.countByKnowledgeBaseIdWithLock(source.knowledgeBaseId, client);
      const existingUrls = await this.sources.findWebPageUrlsByKnowledgeBaseId(source.knowledgeBaseId, client);
      const pageKey = WebPageAddressMapper.toPageKey(url);

      let result: "created" | "duplicate" | "full" = "created";
      if (existingUrls.some(existing => WebPageAddressMapper.toPageKey(existing) === pageKey)) result = "duplicate";
      else if (count >= this.maxSourcesPerKnowledgeBase) result = "full";
      else await this.sources.create(source, client);

      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        // The original failure is the one worth reporting to the caller.
        this.logger.error("Web page source creation rollback failed", rollbackError, { knowledgeBaseId: source.knowledgeBaseId });
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
