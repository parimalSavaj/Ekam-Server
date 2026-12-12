/** Identity attached to a request by AuthMiddleware.requireSession(). Always derived from the session, never from client input. */
export type AuthenticatedUser = {
  userId: string;
};

/**
 * Work the application has to do around events of the authentication library. The library only knows
 * about its own tables, so anything outside them (such as stored files) is handed to it through these.
 */
export type AuthHooks = {
  /**
   * Runs before an account is deleted. It must remove everything the account owns outside the
   * authentication tables. If it throws, the account is not deleted, so the user can try again.
   */
  beforeDeleteUser(userId: string): Promise<void>;
};
