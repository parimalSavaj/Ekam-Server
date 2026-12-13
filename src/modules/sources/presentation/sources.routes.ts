import { Router } from "express";
import type { StorageOptions } from "../../../infrastructure/external-services/storage/storage.types.js";
import { ROUTE_PATHS } from "../../../shared/constants/route-path.constants.js";
import { AuthMiddleware } from "../../../shared/middlewares/auth.middleware.js";
import { ValidationMiddleware } from "../../../shared/middlewares/validate.middleware.js";
import type { IAuthService } from "../../../shared/services/auth/auth.service.interface.js";
import type { IDatabaseService } from "../../../shared/services/database/database.service.interface.js";
import type { IIdService } from "../../../shared/services/id/id.service.interface.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";
import { SourcesFactory } from "../sources.factory.js";
import type { UploadLimits } from "../types/upload-limits.types.js";
import type { SourcesController } from "./sources.controller.js";
import {
  cancelFileUploadParamsSchema,
  completeMultipartUploadBodySchema,
  completeMultipartUploadParamsSchema,
  confirmFileUploadsBodySchema,
  confirmFileUploadsParamsSchema,
  createUploadUrlsBodySchema,
  createUploadUrlsParamsSchema,
  createWebPageSourceBodySchema,
  createWebPageSourceParamsSchema,
  deleteSourceParamsSchema,
  listSourcesParamsSchema,
  listSourcesQuerySchema,
} from "./sources.validation.js";

export class SourcesRoutes {
  private readonly router = Router();
  private readonly controller: SourcesController;

  constructor(
    db: IDatabaseService,
    logger: ILoggerService,
    ids: IIdService,
    private readonly auth: IAuthService,
    storageOptions: StorageOptions,
    uploadLimits: UploadLimits,
    maxSourcesPerKnowledgeBase: number,
  ) {
    this.controller = SourcesFactory.create(db, logger, ids, storageOptions, uploadLimits, maxSourcesPerKnowledgeBase);
    this.setupRoutes();
  }

  private setupRoutes(): void {
    const requireSession = AuthMiddleware.requireSession(this.auth);

    // Source data is private to the signed-in user and must never be cached.
    this.router.use(ROUTE_PATHS.SOURCES.BASE, (_req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      next();
    });

    this.router.get(
      ROUTE_PATHS.SOURCES.BASE,
      requireSession,
      ValidationMiddleware.validateParams(listSourcesParamsSchema),
      ValidationMiddleware.validateQuery(listSourcesQuerySchema),
      this.controller.listSources,
    );
    this.router.post(
      ROUTE_PATHS.SOURCES.WEB_PAGES,
      requireSession,
      ValidationMiddleware.validateParams(createWebPageSourceParamsSchema),
      ValidationMiddleware.validateBody(createWebPageSourceBodySchema),
      this.controller.createWebPageSource,
    );
    // Files do not pass through this server. The browser asks for upload links, sends the files
    // straight to object storage, and then confirms them to turn them into sources.
    this.router.post(
      ROUTE_PATHS.SOURCES.UPLOAD_URLS,
      requireSession,
      ValidationMiddleware.validateParams(createUploadUrlsParamsSchema),
      ValidationMiddleware.validateBody(createUploadUrlsBodySchema),
      this.controller.createUploadUrls,
    );
    // Big files are cut into parts by the browser and sent straight to storage; this joins the parts.
    this.router.post(
      ROUTE_PATHS.SOURCES.COMPLETE_FILE_UPLOAD,
      requireSession,
      ValidationMiddleware.validateParams(completeMultipartUploadParamsSchema),
      ValidationMiddleware.validateBody(completeMultipartUploadBodySchema),
      this.controller.completeMultipartUpload,
    );
    this.router.post(
      ROUTE_PATHS.SOURCES.CONFIRM_FILES,
      requireSession,
      ValidationMiddleware.validateParams(confirmFileUploadsParamsSchema),
      ValidationMiddleware.validateBody(confirmFileUploadsBodySchema),
      this.controller.confirmFileUploads,
    );
    this.router.delete(
      ROUTE_PATHS.SOURCES.FILE_UPLOAD_BY_ID,
      requireSession,
      ValidationMiddleware.validateParams(cancelFileUploadParamsSchema),
      this.controller.cancelFileUpload,
    );
    this.router.delete(
      ROUTE_PATHS.SOURCES.BY_ID,
      requireSession,
      ValidationMiddleware.validateParams(deleteSourceParamsSchema),
      this.controller.deleteSource,
    );
  }

  getRouter(): Router { return this.router; }
}
