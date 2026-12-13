import { HTTP_STATUS } from "../constants/status-code.constants.js";

export class ApiError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = new.target.name;
  }

  toJSON(): { statusCode: number; message: string } {
    return { statusCode: this.statusCode, message: this.message };
  }
}

export class NotFoundError extends ApiError {
  constructor(message = "Route not found") {
    super(HTTP_STATUS.NOT_FOUND, message);
  }
}

export class ValidationError extends ApiError {
  constructor(message = "Invalid request") {
    super(HTTP_STATUS.BAD_REQUEST, message);
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = "Authentication required") {
    super(HTTP_STATUS.UNAUTHORIZED, message);
  }
}

export class ConflictError extends ApiError {
  constructor(message = "The request conflicts with the current state") {
    super(HTTP_STATUS.CONFLICT, message);
  }
}

export class TooManyRequestsError extends ApiError {
  constructor(message = "Too many requests - please try again later") {
    super(HTTP_STATUS.TOO_MANY_REQUESTS, message);
  }
}

/** Something the server depends on (such as file storage) is down. The same request can work later. */
export class ServiceUnavailableError extends ApiError {
  constructor(message = "The service is not available right now - please try again") {
    super(HTTP_STATUS.SERVICE_UNAVAILABLE, message);
  }
}

export class InternalError extends ApiError {
  constructor(message = "Internal server error") {
    super(HTTP_STATUS.INTERNAL_SERVER_ERROR, message);
  }
}
