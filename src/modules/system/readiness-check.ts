import type { IStorageExternalService } from "../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { IDatabaseService } from "../../shared/services/database/database.service.interface.js";
import type { ILoggerService } from "../../shared/services/logger/logger.service.interface.js";

type ServiceName = "database" | "storage";
type ServiceStatus = "ok" | "down";

export type Readiness = {
  /** ready: everything works. degraded: only adding and deleting files is affected. unavailable: the app cannot work. */
  status: "ready" | "degraded" | "unavailable";
  checks: Record<ServiceName, ServiceStatus>;
};

/** An answer is used again for this long, so calling the endpoint very often cannot load the services. */
const REUSE_MS = 5_000;

/**
 * Checks the services the app cannot do its work without. Nothing works without the database. Without storage,
 * login and lists still work, so it is reported but does not make the server unavailable.
 * Optional or unused services do not belong here: one of them being down must never stop traffic to the app.
 */
export class ReadinessCheck {
  private latest: { startedAt: number; result: Promise<Readiness> } | undefined;
  private readonly known: Record<ServiceName, ServiceStatus> = { database: "ok", storage: "ok" };

  constructor(
    private readonly db: IDatabaseService,
    private readonly storage: IStorageExternalService,
    private readonly logger: ILoggerService,
  ) {}

  run(): Promise<Readiness> {
    if (!this.latest || Date.now() - this.latest.startedAt >= REUSE_MS) {
      this.latest = { startedAt: Date.now(), result: this.check() };
    }
    return this.latest.result;
  }

  private async check(): Promise<Readiness> {
    const [database, storage] = await Promise.all([
      this.statusOf("database", () => this.db.checkAvailable()),
      this.statusOf("storage", () => this.storage.checkAvailable()),
    ]);
    const status = database === "down" ? "unavailable" : storage === "down" ? "degraded" : "ready";
    return { status, checks: { database, storage } };
  }

  private async statusOf(service: ServiceName, probe: () => Promise<void>): Promise<ServiceStatus> {
    let status: ServiceStatus = "ok";
    let cause: unknown;
    try {
      await probe();
    } catch (error) {
      status = "down";
      cause = error;
    }
    // Logged only when it changes, because monitoring calls this every few seconds.
    if (status !== this.known[service]) {
      this.known[service] = status;
      if (status === "down") this.logger.error("A required service is not available", cause, { service });
      else this.logger.info("A required service is available again", { service });
    }
    return status;
  }
}
