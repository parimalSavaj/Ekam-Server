/** Upload rules of the sources module. The values come from config through server.ts. */
export type UploadLimits = {
  /** Largest accepted file, in bytes. */
  maxFileBytes: number;
  /** Most requests for upload links one user may send per minute. */
  maxLinkRequestsPerMinute: number;
};
