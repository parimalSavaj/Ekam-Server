import { StorageExternalService } from "../../infrastructure/external-services/storage/storage.external-service.js";
import type { StorageOptions } from "../../infrastructure/external-services/storage/storage.types.js";
import type { IDatabaseService } from "../../shared/services/database/database.service.interface.js";
import type { ILoggerService } from "../../shared/services/logger/logger.service.interface.js";
import { ReadinessCheck } from "./readiness-check.js";

export class HealthFactory {
  static create(db: IDatabaseService, logger: ILoggerService, storageOptions: StorageOptions): ReadinessCheck {
    return new ReadinessCheck(db, new StorageExternalService(storageOptions), logger);
  }
}
