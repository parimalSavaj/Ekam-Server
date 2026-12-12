import { KnowledgeBaseEntity } from "../../../domain/entities/knowledge-base.entity.js";
import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import type { IWorkspacesRepository } from "../../../infrastructure/repositories/workspaces/workspaces.repository.interface.js";
import { ConflictError, InternalError, NotFoundError } from "../../../shared/core/api-error.js";
import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { IIdService } from "../../../shared/services/id/id.service.interface.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { CreateKnowledgeBaseResponseDto, type CreateKnowledgeBaseRequestDto } from "./dtos/create-knowledge-base.dto.js";

export class CreateKnowledgeBaseUseCase {
  constructor(
    private readonly db: IDatabaseService,
    private readonly workspaces: IWorkspacesRepository,
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly ids: IIdService,
    private readonly logger: ILoggerService,
    private readonly maxKnowledgeBasesPerWorkspace: number,
  ) {}

  async execute(dto: CreateKnowledgeBaseRequestDto): Promise<CreateKnowledgeBaseResponseDto> {
    // Workspaces of other users look exactly like missing ones, so ids cannot be probed.
    const workspace = await this.workspaces.findByIdAndOwnerId(dto.workspaceId, dto.userId);
    if (!workspace) throw new NotFoundError("Workspace not found");

    const knowledgeBase = KnowledgeBaseEntity.create({
      id: this.ids.generate(),
      workspaceId: workspace.id,
      name: dto.name,
      description: dto.description,
    });

    // The count and the insert share a transaction, so requests sent at the same moment cannot pass the limit together.
    let limitReached: boolean;
    try {
      limitReached = !(await this.createWithinLimit(knowledgeBase));
    } catch (error) {
      this.logger.error("Knowledge base creation failed", error, { workspaceId: dto.workspaceId, userId: dto.userId });
      throw new InternalError("Could not create the knowledge base - please try again");
    }
    if (limitReached) {
      this.logger.info("Knowledge base limit reached", {
        workspaceId: dto.workspaceId,
        userId: dto.userId,
        limit: this.maxKnowledgeBasesPerWorkspace,
      });
      throw new ConflictError(
        `This workspace has reached its knowledge base limit (${this.maxKnowledgeBasesPerWorkspace}). Delete one to create another.`,
      );
    }

    this.logger.info("Knowledge base created", {
      knowledgeBaseId: knowledgeBase.id,
      workspaceId: dto.workspaceId,
      userId: dto.userId,
    });
    return CreateKnowledgeBaseResponseDto.toResponse(knowledgeBase);
  }

  /** Saves the knowledge base unless the workspace is at the limit. Returns false when the limit is reached. */
  private async createWithinLimit(knowledgeBase: KnowledgeBaseEntity): Promise<boolean> {
    const client = await this.db.getClient();
    try {
      await client.query("BEGIN");
      const count = await this.knowledgeBases.countByWorkspaceIdWithLock(knowledgeBase.workspaceId, client);
      const allowed = count < this.maxKnowledgeBasesPerWorkspace;
      if (allowed) await this.knowledgeBases.create(knowledgeBase, client);
      await client.query("COMMIT");
      return allowed;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        // The original failure is the one worth reporting to the caller.
        this.logger.error("Knowledge base creation rollback failed", rollbackError, {
          workspaceId: knowledgeBase.workspaceId,
        });
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
