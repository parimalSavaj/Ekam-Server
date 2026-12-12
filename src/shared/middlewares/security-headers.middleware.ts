import type { RequestHandler } from "express";

/** Network settings that depend on where the server runs. They come from config through server.ts. */
export type HttpSecurityOptions = {
  /** Addresses of the reverse proxies in front of the server. Empty when clients connect directly. */
  trustedProxies: readonly string[];
  /** Tell browsers to use HTTPS only. Production only, because local development runs on plain HTTP. */
  enableHsts: boolean;
};

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** Sets the standard protective headers on every response. The API only answers with JSON. */
export class SecurityHeadersMiddleware {
  /**
   * @param enableHsts Add Strict-Transport-Security. Production only.
   * @param lockDownContent Add a Content-Security-Policy that allows nothing to load. Left off in
   *   development, where the Better Auth reference page is served and needs scripts.
   */
  static apply(enableHsts: boolean, lockDownContent: boolean): RequestHandler {
    return (_req, res, next) => {
      // A JSON answer must never be reinterpreted as something else by the browser.
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Frame-Options", "DENY");
      if (lockDownContent) {
        res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
      }
      if (enableHsts) {
        res.setHeader("Strict-Transport-Security", `max-age=${ONE_YEAR_SECONDS}; includeSubDomains`);
      }
      next();
    };
  }
}
