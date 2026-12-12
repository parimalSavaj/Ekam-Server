import type { PoolClient } from "pg";
import type { WorkspaceEntity } from "../../../domain/entities/workspace.entity.js";

export interface IWorkspacesRepository {
  create(entity: WorkspaceEntity, client?: PoolClient): Promise<void>;
  /**
   * Counts the owner's workspaces and makes other calls for the same owner wait until the transaction
   * ends, so two creates at the same moment cannot both pass the limit. Needs a transaction's client.
   */
  countByOwnerIdWithLock(ownerId: string, client: PoolClient): Promise<number>;
  /** The caller's workspaces, oldest first. */
  findAllByOwnerId(ownerId: string): Promise<WorkspaceEntity[]>;
  /** Null when the workspace does not exist or belongs to someone else. */
  findByIdAndOwnerId(id: string, ownerId: string): Promise<WorkspaceEntity | null>;
  /** Saves the name and updated_at. Returns false when no workspace of this owner matched. */
  update(entity: WorkspaceEntity): Promise<boolean>;
  /** Returns false when no workspace of this owner matched. */
  deleteByIdAndOwnerId(id: string, ownerId: string): Promise<boolean>;
}
