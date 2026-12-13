export interface ILoggerService {
  info(message: string, context?: Record<string, unknown>): void;
  error(message: string, error: unknown, context?: Record<string, unknown>): void;
  /** Runs the callback, and adds the id to every line logged by it or by anything it starts. */
  runWithRequestId(requestId: string, callback: () => void): void;
}
