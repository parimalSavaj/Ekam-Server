/** Counts how often a user asks for storage upload links. */
export interface IUploadLinkLimitsRepository {
  /**
   * Adds one request to the user's count and returns the count, including this request. The count
   * starts again at 1 when the time window has passed. One atomic statement, so requests sent at the
   * same moment are all counted.
   */
  countRequest(userId: string, windowSeconds: number): Promise<number>;
}
