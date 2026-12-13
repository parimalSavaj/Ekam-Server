import { AsyncLocalStorage } from "node:async_hooks";
import type { ILoggerService } from "./logger.service.interface.js";

export class LoggerService implements ILoggerService {
  private static instance: LoggerService | undefined;
  /** The id of the request being handled. Node.js carries it along through every await. */
  private readonly requestIds = new AsyncLocalStorage<string>();

  private constructor() {}

  static getInstance(): LoggerService {
    return (this.instance ??= new LoggerService());
  }

  runWithRequestId(requestId: string, callback: () => void): void {
    this.requestIds.run(requestId, callback);
  }

  info(message: string, context?: Record<string, unknown>): void {
    const requestId = this.requestIds.getStore();
    process.stdout.write(`${JSON.stringify({ level: "info", timestamp: new Date().toISOString(), requestId, message, context })}\n`);
  }

  error(message: string, error: unknown, context?: Record<string, unknown>): void {
    const details = error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : { message: String(error) };
    const requestId = this.requestIds.getStore();
    process.stderr.write(`${JSON.stringify({ level: "error", timestamp: new Date().toISOString(), requestId, message, error: details, context })}\n`);
  }
}
