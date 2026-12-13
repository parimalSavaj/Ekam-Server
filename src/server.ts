import { App } from "./app.js";
import { AuthFactory } from "./modules/auth/auth.factory.js";
import { AuthService } from "./shared/services/auth/auth.service.js";
import { DatabaseService } from "./shared/services/database/database.service.js";
import { IdService } from "./shared/services/id/id.service.js";
import { LoggerService } from "./shared/services/logger/logger.service.js";

const logger = LoggerService.getInstance();

/** Longest time a crashed server may take to finish open requests. A little over the normal shutdown limit. */
const CRASH_EXIT_MS = 12_000;

/** Set once the server accepts requests. Before that there is nothing to finish. */
let shutDown: ((reason: string) => void) | undefined;
let crashing = false;

/**
 * An error nobody caught: the server may be in a broken state, so it must not go on. It logs the error, stops
 * taking requests, finishes the open ones and exits with code 1, so the host starts a new one.
 */
function crash(message: string, error: unknown): void {
  logger.error(message, error);
  if (crashing || !shutDown) process.exit(1);
  crashing = true;
  process.exitCode = 1;
  setTimeout(() => process.exit(1), CRASH_EXIT_MS).unref();
  shutDown("crash");
}

process.on("uncaughtException", error => crash("Uncaught exception", error));
process.on("unhandledRejection", reason => crash("Unhandled promise rejection", reason));

async function main(): Promise<void> {
  // Validate configuration after the logger is ready to report startup failures.
  const { config } = await import("./shared/config/index.js");

  // Refuse to start without a working database instead of failing on the first request.
  const db = DatabaseService.getInstance(logger, config.database);
  try {
    await db.connect();
  } catch (error) {
    await db.close();
    throw error;
  }

  const auth = AuthService.getInstance(db.getAuthPool(), logger, AuthFactory.createHooks(db, logger, config.storage));
  const ids = IdService.getInstance();
  const app = App.create(
    logger,
    config.isDevelopment,
    auth,
    config.auth.clientURL,
    db,
    ids,
    config.storage,
    config.uploads,
    config.workspaces.maxPerUser,
    config.knowledgeBases.maxPerWorkspace,
    config.sources.maxPerKnowledgeBase,
    { trustedProxies: config.security.trustedProxies, enableHsts: config.security.enableHsts },
  );
  const server = app.listen(config.port, config.host, () => {
    logger.info("Server started", { host: config.host, port: config.port });
  });

  server.on("error", error => {
    logger.error("Server failed to listen", error);
    process.exitCode = 1;
    void db.close();
  });

  let stopping = false;
  const stop = (reason: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info("Server stopping", { reason });

    const timeout = setTimeout(() => {
      logger.error("Server shutdown timed out", new Error("Open connections did not close"));
      server.closeAllConnections();
      process.exitCode = 1;
    }, 10_000);
    timeout.unref();

    // Stop accepting requests first, then close the database once in-flight work is done.
    server.close(error => {
      clearTimeout(timeout);
      if (error) {
        logger.error("Server shutdown failed", error);
        process.exitCode = 1;
      } else {
        logger.info("Server stopped");
      }

      db.close().then(
        () => logger.info("Database connections closed"),
        (closeError: unknown) => {
          logger.error("Database shutdown failed", closeError);
          process.exitCode = 1;
        },
      );
    });
  };

  shutDown = stop;
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
}

void main().catch((error: unknown) => {
  logger.error("Server startup failed", error);
  process.exitCode = 1;
});
