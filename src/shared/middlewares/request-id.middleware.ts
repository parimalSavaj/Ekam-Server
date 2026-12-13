import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import type { ILoggerService } from "../services/logger/logger.service.interface.js";

/**
 * Gives every request a short id. It is added to each log line written while the request is handled, and sent
 * back in the X-Request-Id header, so an error a user reports can be found in the logs.
 * An id sent by the caller is ignored, so nobody can put their own text into the logs.
 */
export class RequestIdMiddleware {
  static apply(logger: ILoggerService): RequestHandler {
    return (_req, res, next) => {
      const requestId = randomBytes(6).toString("hex");
      res.locals.requestId = requestId;
      res.setHeader("X-Request-Id", requestId);
      logger.runWithRequestId(requestId, next);
    };
  }
}
