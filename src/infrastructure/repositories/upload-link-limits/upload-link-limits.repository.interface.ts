/** Counts how often a user asks for storage upload links. */
export interface IUploadLinkLimitsRepository {
  /**
   * Saves this request and returns true when the user sent fewer than maxRequests in the last windowSeconds.
   * Returns false and saves nothing otherwise. One atomic statement, so requests sent at the same moment
   * can never pass the limit together.
   */
  tryRecordRequest(userId: string, windowSeconds: number, maxRequests: number): Promise<boolean>;
}
