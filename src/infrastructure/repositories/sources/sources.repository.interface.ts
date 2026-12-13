import type { SourceEntity } from "../../../domain/entities/source.entity.js";

/**
 * Reads and deletes are scoped through the workspace owner, so a source in someone else's
 * workspace behaves exactly like a missing one. Callers of create, createIfAbsent, findByIdInKnowledgeBase and findAll have already
 * checked that the knowledge base belongs to the owner.
 */
export interface ISourcesRepository {
  create(entity: SourceEntity): Promise<void>;
  /**
   * Saves the source unless one with the same id exists. Returns false when it exists, so the same
   * upload can be confirmed twice (even at the same moment) and still become one source.
   */
  createIfAbsent(entity: SourceEntity): Promise<boolean>;
  /** Null when the knowledge base has no source with this id. The caller has checked the owner. */
  findByIdInKnowledgeBase(id: string, knowledgeBaseId: string): Promise<SourceEntity | null>;
  /** The knowledge base's sources, oldest first. */
  findAllByKnowledgeBaseId(knowledgeBaseId: string): Promise<SourceEntity[]>;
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
