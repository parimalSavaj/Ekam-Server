import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { IUploadLinkLimitsRepository } from "./upload-link-limits.repository.interface.js";
import type { UploadLinkLimitCountRow } from "./upload-link-limits.types.js";

export class UploadLinkLimitsRepository implements IUploadLinkLimitsRepository {
  private readonly TABLE = "upload_link_limits";

  constructor(private readonly db: IDatabaseService) {}

  async countRequest(userId: string, windowSeconds: number): Promise<number> {
    const windowPassed = `${this.TABLE}.window_started_at <= NOW() - make_interval(secs => $2)`;
    const sql =
      `INSERT INTO ${this.TABLE} (user_id, window_started_at, request_count) VALUES ($1, NOW(), 1) ` +
      "ON CONFLICT (user_id) DO UPDATE SET " +
      `request_count = CASE WHEN ${windowPassed} THEN 1 ELSE ${this.TABLE}.request_count + 1 END, ` +
      `window_started_at = CASE WHEN ${windowPassed} THEN NOW() ELSE ${this.TABLE}.window_started_at END ` +
      "RETURNING request_count";
    const row = await this.db.selectOne<UploadLinkLimitCountRow>(sql, [userId, windowSeconds]);
    if (!row) throw new Error("The upload link count was not returned");
    return row.request_count;
  }
}
