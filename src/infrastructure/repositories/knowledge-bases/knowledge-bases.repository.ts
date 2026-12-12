import type { PoolClient } from "pg";
import { KnowledgeBaseEntity } from "../../../domain/entities/knowledge-base.entity.js";
import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { IKnowledgeBasesRepository } from "./knowledge-bases.repository.interface.js";
import type { KnowledgeBaseCountRow, KnowledgeBaseRow } from "./knowledge-bases.types.js";

const COLUMNS = "id, workspace_id, name, description, created_at, updated_at";

// Ownership lives on the workspace (workspaces.owner_id). Until membership and roles exist,
// "may act on this knowledge base" means "owns its workspace".
const OWNS_WORKSPACE = "EXISTS (SELECT 1 FROM workspaces w WHERE w.id = knowledge_bases.workspace_id AND w.owner_id = ";

export class KnowledgeBasesRepository implements IKnowledgeBasesRepository {
  private readonly TABLE = "knowledge_bases";

  constructor(private readonly db: IDatabaseService) {}

  async create(entity: KnowledgeBaseEntity, client?: PoolClient): Promise<void> {
    const sql = `INSERT INTO ${this.TABLE} (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6)`;
    const params = [
      entity.id,
      entity.workspaceId,
      entity.name,
      entity.description,
      entity.createdAt,
      entity.updatedAt,
    ];
    if (client) {
      await client.query(sql, params);
    } else {
      await this.db.insert(sql, params);
    }
  }

  async findPageByWorkspaceId(workspaceId: string, limit: number, offset: number): Promise<KnowledgeBaseEntity[]> {
    // The id breaks ties between equal times, so a row never repeats or goes missing between pages.
    const sql = `SELECT ${COLUMNS} FROM ${this.TABLE} WHERE workspace_id = $1 ORDER BY created_at, id LIMIT $2 OFFSET $3`;
    const rows = await this.db.select<KnowledgeBaseRow>(sql, [workspaceId, limit, offset]);
    return rows.map(row => this.toEntity(row));
  }

  async countByWorkspaceId(workspaceId: string): Promise<number> {
    const sql = `SELECT COUNT(*)::int AS count FROM ${this.TABLE} WHERE workspace_id = $1`;
    const row = await this.db.selectOne<KnowledgeBaseCountRow>(sql, [workspaceId]);
    return row?.count ?? 0;
  }

  async countByWorkspaceIdWithLock(workspaceId: string, client: PoolClient): Promise<number> {
    // The lock and the count are separate statements, so the count sees what the previous lock holder saved.
    await client.query("SELECT id FROM workspaces WHERE id = $1 FOR NO KEY UPDATE", [workspaceId]);
    const sql = `SELECT COUNT(*)::int AS count FROM ${this.TABLE} WHERE workspace_id = $1`;
    const result = await client.query<KnowledgeBaseCountRow>(sql, [workspaceId]);
    return result.rows[0]?.count ?? 0;
  }

  async findByIdInWorkspaceOfOwner(id: string, workspaceId: string, ownerId: string): Promise<KnowledgeBaseEntity | null> {
    const sql = `SELECT ${COLUMNS} FROM ${this.TABLE} WHERE id = $1 AND workspace_id = $2 AND ${OWNS_WORKSPACE}$3)`;
    const row = await this.db.selectOne<KnowledgeBaseRow>(sql, [id, workspaceId, ownerId]);
    return row ? this.toEntity(row) : null;
  }

  async update(entity: KnowledgeBaseEntity, ownerId: string): Promise<boolean> {
    const sql =
      `UPDATE ${this.TABLE} SET name = $1, description = $2, updated_at = $3 ` +
      `WHERE id = $4 AND workspace_id = $5 AND ${OWNS_WORKSPACE}$6)`;
    const affected = await this.db.execute(sql, [
      entity.name,
      entity.description,
      entity.updatedAt,
      entity.id,
      entity.workspaceId,
      ownerId,
    ]);
    return affected > 0;
  }

  async deleteByIdInWorkspaceOfOwner(id: string, workspaceId: string, ownerId: string): Promise<boolean> {
    const sql = `DELETE FROM ${this.TABLE} WHERE id = $1 AND workspace_id = $2 AND ${OWNS_WORKSPACE}$3)`;
    const affected = await this.db.execute(sql, [id, workspaceId, ownerId]);
    return affected > 0;
  }

  // --- Private mapper: DB row -> Entity ---
  private toEntity(row: KnowledgeBaseRow): KnowledgeBaseEntity {
    return KnowledgeBaseEntity.fromRecord(row);
  }
}
