import type { PoolClient } from "pg";
import { SourceEntity } from "../../../domain/entities/source.entity.js";
import type { SourceType } from "../../../domain/enums/source-type.enum.js";
import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { ISourcesRepository } from "./sources.repository.interface.js";
import type { SourceCountRow, SourceRow, SourceStorageKeyRow, SourceTypeTotalsRow, SourceUrlRow } from "./sources.types.js";

const COLUMNS =
  "id, knowledge_base_id, type, name, url, storage_key, size_bytes, content_type, status, created_at, updated_at";

// Ownership lives on the workspace (workspaces.owner_id). Until membership and roles exist,
// "may act on this source" means "owns the workspace of its knowledge base".
const OWNS_KNOWLEDGE_BASE =
  "EXISTS (SELECT 1 FROM knowledge_bases kb JOIN workspaces w ON w.id = kb.workspace_id " +
  "WHERE kb.id = sources.knowledge_base_id AND kb.workspace_id = ";

export class SourcesRepository implements ISourcesRepository {
  private readonly TABLE = "sources";
  private readonly INSERT = `INSERT INTO ${this.TABLE} (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`;

  constructor(private readonly db: IDatabaseService) {}

  async create(entity: SourceEntity, client?: PoolClient): Promise<void> {
    const params = this.toParams(entity);
    if (client) {
      await client.query(this.INSERT, params);
    } else {
      await this.db.insert(this.INSERT, params);
    }
  }

  async createIfAbsent(entity: SourceEntity, client?: PoolClient): Promise<boolean> {
    const sql = `${this.INSERT} ON CONFLICT (id) DO NOTHING`;
    const params = this.toParams(entity);
    const affected = client ? ((await client.query(sql, params)).rowCount ?? 0) : await this.db.execute(sql, params);
    return affected > 0;
  }

  async countByKnowledgeBaseId(knowledgeBaseId: string): Promise<number> {
    const sql = `SELECT COUNT(*)::int AS count FROM ${this.TABLE} WHERE knowledge_base_id = $1`;
    const row = await this.db.selectOne<SourceCountRow>(sql, [knowledgeBaseId]);
    return row?.count ?? 0;
  }

  async countByKnowledgeBaseIdWithLock(knowledgeBaseId: string, client: PoolClient): Promise<number> {
    // The lock and the count are separate statements, so the count sees what the previous lock holder saved.
    await client.query("SELECT id FROM knowledge_bases WHERE id = $1 FOR NO KEY UPDATE", [knowledgeBaseId]);
    const sql = `SELECT COUNT(*)::int AS count FROM ${this.TABLE} WHERE knowledge_base_id = $1`;
    const result = await client.query<SourceCountRow>(sql, [knowledgeBaseId]);
    return result.rows[0]?.count ?? 0;
  }

  async findWebPageUrlsByKnowledgeBaseId(knowledgeBaseId: string, client?: PoolClient): Promise<string[]> {
    const sql = `SELECT url FROM ${this.TABLE} WHERE knowledge_base_id = $1 AND url IS NOT NULL`;
    const rows = client
      ? (await client.query<SourceUrlRow>(sql, [knowledgeBaseId])).rows
      : await this.db.select<SourceUrlRow>(sql, [knowledgeBaseId]);
    return rows.map(row => row.url);
  }

  async findByIdInKnowledgeBase(id: string, knowledgeBaseId: string): Promise<SourceEntity | null> {
    const sql = `SELECT ${COLUMNS} FROM ${this.TABLE} WHERE id = $1 AND knowledge_base_id = $2`;
    const row = await this.db.selectOne<SourceRow>(sql, [id, knowledgeBaseId]);
    return row ? this.toEntity(row) : null;
  }

  async findPageByKnowledgeBaseId(
    knowledgeBaseId: string,
    type: SourceType | null,
    limit: number,
    offset: number,
  ): Promise<SourceEntity[]> {
    // The id breaks ties between equal times, so a row never repeats or goes missing between pages.
    const sql =
      `SELECT ${COLUMNS} FROM ${this.TABLE} WHERE knowledge_base_id = $1 AND ($2::text IS NULL OR type = $2) ` +
      "ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4";
    const rows = await this.db.select<SourceRow>(sql, [knowledgeBaseId, type, limit, offset]);
    return rows.map(row => this.toEntity(row));
  }

  async findTotalsByKnowledgeBaseId(
    knowledgeBaseId: string,
  ): Promise<{ type: SourceType; count: number; sizeBytes: number }[]> {
    // The size is cast to float8, because the driver returns a BIGINT as text. Whole bytes stay exact far beyond any real total.
    const sql =
      "SELECT type, COUNT(*)::int AS count, COALESCE(SUM(size_bytes), 0)::float8 AS size_bytes " +
      `FROM ${this.TABLE} WHERE knowledge_base_id = $1 GROUP BY type`;
    const rows = await this.db.select<SourceTypeTotalsRow>(sql, [knowledgeBaseId]);
    return rows.map(row => ({ type: row.type as SourceType, count: row.count, sizeBytes: row.size_bytes }));
  }

  async deleteByIdInKnowledgeBaseOfOwner(
    id: string,
    knowledgeBaseId: string,
    workspaceId: string,
    ownerId: string,
  ): Promise<SourceEntity | null> {
    const sql =
      `DELETE FROM ${this.TABLE} WHERE id = $1 AND knowledge_base_id = $2 AND ${OWNS_KNOWLEDGE_BASE}$3 AND w.owner_id = $4) ` +
      `RETURNING ${COLUMNS}`;
    // DELETE ... RETURNING reads and removes the row in one statement, so a stored file is never orphaned by a race.
    const rows = await this.db.select<SourceRow>(sql, [id, knowledgeBaseId, workspaceId, ownerId]);
    const row = rows[0];
    return row ? this.toEntity(row) : null;
  }

  async findStorageKeysByKnowledgeBaseId(knowledgeBaseId: string): Promise<string[]> {
    const sql = `SELECT storage_key FROM ${this.TABLE} WHERE knowledge_base_id = $1 AND storage_key IS NOT NULL`;
    const rows = await this.db.select<SourceStorageKeyRow>(sql, [knowledgeBaseId]);
    return rows.map(row => row.storage_key);
  }

  async findStorageKeysByWorkspaceId(workspaceId: string): Promise<string[]> {
    const sql =
      `SELECT s.storage_key FROM ${this.TABLE} s ` +
      "JOIN knowledge_bases kb ON kb.id = s.knowledge_base_id " +
      "WHERE kb.workspace_id = $1 AND s.storage_key IS NOT NULL";
    const rows = await this.db.select<SourceStorageKeyRow>(sql, [workspaceId]);
    return rows.map(row => row.storage_key);
  }

  async findStorageKeysByOwnerId(ownerId: string): Promise<string[]> {
    const sql =
      `SELECT s.storage_key FROM ${this.TABLE} s ` +
      "JOIN knowledge_bases kb ON kb.id = s.knowledge_base_id " +
      "JOIN workspaces w ON w.id = kb.workspace_id " +
      "WHERE w.owner_id = $1 AND s.storage_key IS NOT NULL";
    const rows = await this.db.select<SourceStorageKeyRow>(sql, [ownerId]);
    return rows.map(row => row.storage_key);
  }

  // --- Private mapper: Entity -> INSERT parameters, in the order of COLUMNS ---
  private toParams(entity: SourceEntity): unknown[] {
    return [
      entity.id,
      entity.knowledgeBaseId,
      entity.type,
      entity.name,
      entity.url,
      entity.storageKey,
      entity.sizeBytes,
      entity.contentType,
      entity.status,
      entity.createdAt,
      entity.updatedAt,
    ];
  }

  // --- Private mapper: DB row -> Entity ---
  private toEntity(row: SourceRow): SourceEntity {
    return SourceEntity.fromRecord(row);
  }
}
