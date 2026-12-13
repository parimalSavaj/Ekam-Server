import { Router } from "express";
import type { StorageOptions } from "../../infrastructure/external-services/storage/storage.types.js";
import { ROUTE_PATHS } from "../../shared/constants/route-path.constants.js";
import { HTTP_STATUS } from "../../shared/constants/status-code.constants.js";
import { ApiResponse } from "../../shared/core/api-response.js";
import type { IDatabaseService } from "../../shared/services/database/database.service.interface.js";
import type { ILoggerService } from "../../shared/services/logger/logger.service.interface.js";
import { HealthFactory } from "./health.factory.js";
import type { ReadinessCheck } from "./readiness-check.js";

// System endpoints are flat and have no business logic.
export class HealthRoutes {
  private readonly router = Router();
  private readonly readiness: ReadinessCheck;

  constructor(db: IDatabaseService, logger: ILoggerService, storageOptions: StorageOptions) {
    this.readiness = HealthFactory.create(db, logger, storageOptions);
    this.setupRoutes();
  }

  private setupRoutes(): void {
    // Is the process alive? It checks nothing else on purpose: a host restarts the server when this fails,
    // and a restart does not repair a database that is down.
    this.router.get(ROUTE_PATHS.SYSTEM.HEALTH, (_req, res): void => {
      res.setHeader("Cache-Control", "no-store");
      res.status(HTTP_STATUS.OK).json(new ApiResponse(HTTP_STATUS.OK, { status: "ok" }));
    });

    // Can the server do its work right now?
    this.router.get(ROUTE_PATHS.SYSTEM.READY, async (_req, res, next): Promise<void> => {
      try {
        const readiness = await this.readiness.run();
        const statusCode = readiness.status === "unavailable" ? HTTP_STATUS.SERVICE_UNAVAILABLE : HTTP_STATUS.OK;
        res.setHeader("Cache-Control", "no-store");
        res.status(statusCode).json(new ApiResponse(statusCode, readiness));
      } catch (error) {
        next(error);
      }
    });
  }

  getRouter(): Router {
    return this.router;
  }
}
