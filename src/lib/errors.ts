/** Errors thrown by services. The API layer turns them into JSON responses. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(400, "VALIDATION_ERROR", message, details);
    this.name = "ValidationError";
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Please sign in again") {
    super(401, "UNAUTHORIZED", message);
    this.name = "UnauthorizedError";
  }
}

/** Wrong shop code / login ID / password at sign-in — counts towards the login lock (`src/lib/rate-limit.ts`) */
export class WrongCredentialsError extends UnauthorizedError {
  constructor(message: string) {
    super(message);
    this.name = "WrongCredentialsError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to do this") {
    super(403, "FORBIDDEN", message);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found") {
    super(404, "NOT_FOUND", message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, "CONFLICT", message);
    this.name = "ConflictError";
  }
}

/** Prisma known request errors carry a code such as "P2002" (unique) or "P2025" (record not found). */
export function isPrismaError(error: unknown, code: string): boolean {
  if (!(error instanceof Error)) return false;
  const value = (error as unknown as { code?: unknown }).code;
  return typeof value === "string" && value === code;
}
