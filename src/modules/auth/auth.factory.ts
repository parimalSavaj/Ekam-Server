import { StorageExternalService } from "../../infrastructure/external-services/storage/storage.external-service.js";
import type { StorageOptions } from "../../infrastructure/external-services/storage/storage.types.js";
import { SourcesRepository } from "../../infrastructure/repositories/sources/sources.repository.js";
import type { AuthHooks } from "../../shared/services/auth/auth.types.js";
import type { IDatabaseService } from "../../shared/services/database/database.service.interface.js";
import type { ILoggerService } from "../../shared/services/logger/logger.service.interface.js";
import { DeleteUserFilesUseCase } from "./application/delete-user-files.use-case.js";

export class AuthFactory {
  /** Wires the work the application does around authentication events (see AuthHooks). */
  static createHooks(db: IDatabaseService, logger: ILoggerService, storageOptions: StorageOptions): AuthHooks {
    // 1. Repositories and external services
    const sourcesRepository = new SourcesRepository(db);
    const storage = new StorageExternalService(storageOptions);

    // 2. Use cases
    const deleteUserFiles = new DeleteUserFilesUseCase(sourcesRepository, storage, logger);

    // 3. Hooks
    return { beforeDeleteUser: userId => deleteUserFiles.execute(userId) };
  }
}
