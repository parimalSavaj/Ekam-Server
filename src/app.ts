import express, { type Express } from "express";
import cors from "cors";
import { AuthRoutes } from "./modules/auth/presentation/auth.routes.js";
import type { IAuthService } from "./shared/services/auth/auth.service.interface.js";
import type { StorageOptions } from "./infrastructure/external-services/storage/storage.types.js";
import { KnowledgeBasesRoutes } from "./modules/knowledge-bases/presentation/knowledge-bases.routes.js";
import type { UploadLimits } from "./modules/sources/types/upload-limits.types.js";
import { SourcesRoutes } from "./modules/sources/presentation/sources.routes.js";
import { HealthRoutes } from "./modules/system/health.routes.js";
import { WorkspacesRoutes } from "./modules/workspaces/presentation/workspaces.routes.js";
import { NotFoundError } from "./shared/core/api-error.js";
import { ErrorHandler } from "./shared/core/error-handler.js";
import { RequestIdMiddleware } from "./shared/middlewares/request-id.middleware.js";
import { SecurityHeadersMiddleware, type HttpSecurityOptions } from "./shared/middlewares/security-headers.middleware.js";
import type { IDatabaseService } from "./shared/services/database/database.service.interface.js";
import type { IIdService } from "./shared/services/id/id.service.interface.js";
import type { ILoggerService } from "./shared/services/logger/logger.service.interface.js";

export class App {
  static create(
    logger: ILoggerService,
    isDevelopment: boolean,
    auth: IAuthService,
    clientURL: string,
    db: IDatabaseService,
    ids: IIdService,
    storageOptions: StorageOptions,
    uploadLimits: UploadLimits,
    maxWorkspacesPerUser: number,
    maxKnowledgeBasesPerWorkspace: number,
    maxSourcesPerKnowledgeBase: number,
    httpSecurity: HttpSecurityOptions,
  ): Express {
    const app = express();
    const errorHandler = new ErrorHandler(logger, isDevelopment);

    app.disable("x-powered-by");
    // Behind a reverse proxy, only the listed proxies may say what the client address is (req.ip).
    if (httpSecurity.trustedProxies.length > 0) app.set("trust proxy", [...httpSecurity.trustedProxies]);
    // First, so every later log line and answer carries the id.
    app.use(RequestIdMiddleware.apply(logger));
    app.use(SecurityHeadersMiddleware.apply(httpSecurity.enableHsts, !isDevelopment));
    app.use(cors({ origin: clientURL, credentials: true, methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"] }));
    app.use(new AuthRoutes(auth).getRouter());
    // Better Auth reads its own request bodies, so JSON parsing must stay after the auth routes.
    app.use(express.json({ limit: "10kb" }));
    app.use(new HealthRoutes(db, logger, storageOptions).getRouter());
    app.use(new WorkspacesRoutes(db, logger, ids, auth, storageOptions, maxWorkspacesPerUser).getRouter());
    app.use(new KnowledgeBasesRoutes(db, logger, ids, auth, storageOptions, maxKnowledgeBasesPerWorkspace).getRouter());
    app.use(new SourcesRoutes(db, logger, ids, auth, storageOptions, uploadLimits, maxSourcesPerKnowledgeBase).getRouter());
    app.use((_req, _res, next): void => next(new NotFoundError()));
    app.use(errorHandler.handleError);

    return app;
  }
}
