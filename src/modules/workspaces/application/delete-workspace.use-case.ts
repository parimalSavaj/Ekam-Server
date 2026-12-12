import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { ISourcesRepository } from "../../../infrastructure/repositories/sources/sources.repository.interface.js";
import type { IWorkspacesRepository } from "../../../infrastructure/repositories/workspaces/workspaces.repository.interface.js";
import { InternalError, NotFoundError } from "../../../shared/core/api-error.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { DeleteWorkspaceResponseDto, type DeleteWorkspaceRequestDto } from "./dtos/delete-workspace.dto.js";

export class DeleteWorkspaceUseCase {
  constructor(
    private readonly workspaces: IWorkspacesRepository,
    private readonly sources: ISourcesRepository,
    private readonly storage: IStorageExternalService,
    private readonly logger: ILoggerService,
  ) {}

  async execute(dto: DeleteWorkspaceRequestDto): Promise<DeleteWorkspaceResponseDto> {
    const context = { workspaceId: dto.workspaceId, userId: dto.userId };

    // The source rows disappear with the workspace, so their stored files are looked up first.
    // The ownership check comes before it, so another user's workspace looks exactly like a missing one.
    const workspace = await this.workspaces.findByIdAndOwnerId(dto.workspaceId, dto.userId);
    if (!workspace) throw new NotFoundError("Workspace not found");
    const storageKeys = await this.sources.findStorageKeysByWorkspaceId(workspace.id);

    let deleted: boolean;
    try {
      deleted = await this.workspaces.deleteByIdAndOwnerId(dto.workspaceId, dto.userId);
    } catch (error) {
      this.logger.error("Workspace deletion failed", error, context);
      throw new InternalError("Could not delete the workspace - please try again");
    }
    if (!deleted) throw new NotFoundError("Workspace not found");

    // The workspace is gone, so the request succeeded. If the files cannot be removed they are
    // only logged: failing now would make a retry answer 404 and leave the files behind for good.
    if (storageKeys.length > 0) {
      try {
        await this.storage.deleteMany(storageKeys);
      } catch (error) {
        this.logger.error("Files of a deleted workspace could not be removed from storage", error, {
          ...context,
          fileCount: storageKeys.length,
        });
      }
    }

    this.logger.info("Workspace deleted", { ...context, fileCount: storageKeys.length });
    return DeleteWorkspaceResponseDto.toResponse({ id: dto.workspaceId });
  }
}
