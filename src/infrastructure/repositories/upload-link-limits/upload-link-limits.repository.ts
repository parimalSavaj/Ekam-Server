import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { IUploadLinkLimitsRepository } from "./upload-link-limits.repository.interface.js";
import type { UploadLinkLimitAllowedRow } from "./upload-link-limits.types.js";

export class UploadLinkLimitsRepository implements IUploadLinkLimitsRepository {
  private readonly TABLE = "upload_link_limits";

  constructor(private readonly db: IDatabaseService) {}

  async tryRecordRequest(userId: string, windowSeconds: number, maxRequests: number): Promise<boolean> {
    // The user's request times that are still inside the window.
    const recent = `SELECT t FROM unnest(l.request_times) AS t WHERE t > NOW() - make_interval(secs => $2)`;
    // A first request inserts the row. Otherwise the row is locked, and the WHERE is checked against its newest
    // version, so requests sent at the same moment are decided one after the other. When the WHERE is false
    // nothing is written and no row comes back: the request is refused and not saved.
    const sql =
      `INSERT INTO ${this.TABLE} AS l (user_id, request_times) VALUES ($1, ARRAY[NOW()]) ` +
      "ON CONFLICT (user_id) DO UPDATE " +
      `SET request_times = ARRAY(${recent} ORDER BY t) || NOW() ` +
      `WHERE (SELECT COUNT(*) FROM (${recent}) AS recent) < $3 ` +
      "RETURNING true AS allowed";
    const row = await this.db.selectOne<UploadLinkLimitAllowedRow>(sql, [userId, windowSeconds, maxRequests]);
    return row?.allowed === true;
  }
}
