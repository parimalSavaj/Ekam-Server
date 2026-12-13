import type { PoolClient } from "pg";
import type { SourceEntity } from "../../../domain/entities/source.entity.js";
import type { SourceType } from "../../../domain/enums/source-type.enum.js";

/**
 * Reads and deletes are scoped through the workspace owner, so a source in someone else's
 * workspace behaves exactly like a missing one. Callers of create, createIfAbsent, findByIdInKnowledgeBase and the
 * page, count and totals methods have already
 * checked that the knowledge base belongs to the owner.
 */
export interface ISourcesRepository {
  create(entity: SourceEntity, client?: PoolClient): Promise<void>;
  /**
   * Saves the source unless one with the same id exists. Returns false when it exists, so the same
   * upload can be confirmed twice (even at the same moment) and still become one source.
   */
  createIfAbsent(entity: SourceEntity, client?: PoolClient): Promise<boolean>;
  countByKnowledgeBaseId(knowledgeBaseId: string): Promise<number>;
  /**
   * Counts the knowledge base's sources and makes other calls for the same knowledge base wait until the
   * transaction ends, so two sources added at the same moment cannot both pass the limit. Needs a transaction's client.
   */
  countByKnowledgeBaseIdWithLock(knowledgeBaseId: string, client: PoolClient): Promise<number>;
  /** The addresses of the knowledge base's web pages. */
  findWebPageUrlsByKnowledgeBaseId(knowledgeBaseId: string, client?: PoolClient): Promise<string[]>;
  /** Null when the knowledge base has no source with this id. The caller has checked the owner. */
  findByIdInKnowledgeBase(id: string, knowledgeBaseId: string): Promise<SourceEntity | null>;
  /** One page of the knowledge base's sources, newest first. A type of null means every type. */
  findPageByKnowledgeBaseId(
    knowledgeBaseId: string,
    type: SourceType | null,
    limit: number,
    offset: number,
  ): Promise<SourceEntity[]>;
  /** The number of sources and their stored size for each type. A type without sources is left out. */
  findTotalsByKnowledgeBaseId(knowledgeBaseId: string): Promise<{ type: SourceType; count: number; sizeBytes: number }[]>;
  /**
   * Deletes the source and returns it, so the caller can remove its stored file.
   * Null when the source does not exist in this knowledge base or the workspace belongs to someone else.
   */
  deleteByIdInKnowledgeBaseOfOwner(
    id: string,
    knowledgeBaseId: string,
    workspaceId: string,
    ownerId: string,
  ): Promise<SourceEntity | null>;
  /** Storage keys of the files in a knowledge base, read before the knowledge base is deleted. */
  findStorageKeysByKnowledgeBaseId(knowledgeBaseId: string): Promise<string[]>;
  /** Storage keys of the files in every knowledge base of a workspace, read before the workspace is deleted. */
  findStorageKeysByWorkspaceId(workspaceId: string): Promise<string[]>;
  /** Storage keys of every file in every workspace the user owns, read before the account is deleted. */
  findStorageKeysByOwnerId(ownerId: string): Promise<string[]>;
}
