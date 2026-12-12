import { WorkspaceEntity } from "../../../domain/entities/workspace.entity.js";
import type { IWorkspacesRepository } from "../../../infrastructure/repositories/workspaces/workspaces.repository.interface.js";
import { ConflictError, InternalError } from "../../../shared/core/api-error.js";
import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { IIdService } from "../../../shared/services/id/id.service.interface.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { CreateWorkspaceResponseDto, type CreateWorkspaceRequestDto } from "./dtos/create-workspace.dto.js";

export class CreateWorkspaceUseCase {
  constructor(
    private readonly db: IDatabaseService,
    private readonly workspaces: IWorkspacesRepository,
    private readonly ids: IIdService,
    private readonly logger: ILoggerService,
    private readonly maxWorkspacesPerUser: number,
  ) {}

  async execute(dto: CreateWorkspaceRequestDto): Promise<CreateWorkspaceResponseDto> {
    const workspace = WorkspaceEntity.create({ id: this.ids.generate(), ownerId: dto.userId, name: dto.name });

    // The count and the insert share a transaction, so requests sent at the same moment cannot pass the limit together.
    let limitReached: boolean;
    try {
      limitReached = !(await this.createWithinLimit(workspace));
    } catch (error) {
      this.logger.error("Workspace creation failed", error, { userId: dto.userId });
      throw new InternalError("Could not create the workspace - please try again");
    }
    if (limitReached) {
      this.logger.info("Workspace limit reached", { userId: dto.userId, limit: this.maxWorkspacesPerUser });
      throw new ConflictError(
        `You have reached your workspace limit (${this.maxWorkspacesPerUser}). Delete one to create another.`,
      );
    }

    this.logger.info("Workspace created", { workspaceId: workspace.id, userId: dto.userId });
    return CreateWorkspaceResponseDto.toResponse(workspace);
  }

  /** Saves the workspace unless the owner is at the limit. Returns false when the limit is reached. */
  private async createWithinLimit(workspace: WorkspaceEntity): Promise<boolean> {
    const client = await this.db.getClient();
    try {
      await client.query("BEGIN");
      const count = await this.workspaces.countByOwnerIdWithLock(workspace.ownerId, client);
      const allowed = count < this.maxWorkspacesPerUser;
      if (allowed) await this.workspaces.create(workspace, client);
      await client.query("COMMIT");
      return allowed;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        // The original failure is the one worth reporting to the caller.
        this.logger.error("Workspace creation rollback failed", rollbackError, { userId: workspace.ownerId });
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
