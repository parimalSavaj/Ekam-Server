import type { RequestHandler } from "express";
import type { AuthSession } from "../../src/infrastructure/auth/create-auth.js";
import type { IAuthService } from "../../src/shared/services/auth/auth.service.interface.js";

const USER_ID_HEADER = "x-test-user-id";

/** Headers that make a request come from this user. A request without them is not logged in. */
export function loggedInAs(userId: string): Record<string, string> {
  return { [USER_ID_HEADER]: userId };
}

/**
 * Takes the place of the Google login, which a test cannot use. Everything after the login is the real code.
 * It is only ever given to the app by TestApp, so the real server cannot use it.
 */
export class FakeAuthService implements IAuthService {
  // The login pages of the real library do not exist in tests.
  readonly handler: RequestHandler = (_req, res): void => {
    res.sendStatus(501);
  };

  async getSession(headers: Headers): Promise<AuthSession | null> {
    const userId = headers.get(USER_ID_HEADER);
    if (!userId) return null;

    const now = new Date();
    return {
      user: {
        id: userId,
        name: "Test user",
        email: `${userId}@example.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      session: {
        id: userId,
        userId,
        token: "test",
        expiresAt: new Date(now.getTime() + 60 * 60 * 1_000),
        createdAt: now,
        updatedAt: now,
      },
    };
  }
}
