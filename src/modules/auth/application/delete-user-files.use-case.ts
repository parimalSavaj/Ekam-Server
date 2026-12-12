import type { IStorageExternalService } from "../../../infrastructure/external-services/storage/storage.external-service.interface.js";
import type { ISourcesRepository } from "../../../infrastructure/repositories/sources/sources.repository.interface.js";
import { InternalError } from "../../../shared/core/api-error.js";
import type { ILoggerService } from "../../../shared/services/logger/logger.service.interface.js";

/**
 * Removes every stored source file of a user before their account is deleted. It is called by the
 * authentication library, not by an HTTP route, so it takes the user id directly instead of a DTO.
 *
 * Files go first and the rows after, on purpose: if storage fails the account is kept, so nothing is
 * left behind that no database row points to, and the user can simply try again.
 * Unconfirmed uploads under tmp/ are not listed here; the storage lifecycle rule deletes them within a day.
 */
export class DeleteUserFilesUseCase {
  constructor(
    private readonly sources: ISourcesRepository,
    private readonly storage: IStorageExternalService,
    private readonly logger: ILoggerService,
  ) {}

  async execute(userId: string): Promise<void> {
    let storageKeys: string[];
    try {
      storageKeys = await this.sources.findStorageKeysByOwnerId(userId);
      if (storageKeys.length > 0) await this.storage.deleteMany(storageKeys);
    } catch (error) {
      this.logger.error("Files of an account could not be removed before deleting it", error, { userId });
      throw new InternalError("Could not delete your files - please try again");
    }

    this.logger.info("Files of an account removed", { userId, fileCount: storageKeys.length });
  }
}
