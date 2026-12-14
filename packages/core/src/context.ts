import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export interface Context {
  readonly db: DatabaseSync;
  /** ISO 8601 UTC string. Real time in production, stepped in tests. */
  now(): string;
  /** Cryptographically random id (UUID v4 in production). */
  newId(): string;
}

export function createContext(db: DatabaseSync, overrides: Partial<Omit<Context, "db">> = {}): Context {
  return {
    db,
    now: overrides.now ?? (() => new Date().toISOString()),
    newId: overrides.newId ?? (() => randomUUID()),
  };
}

export class NotFoundError extends Error {
  constructor(what: string, id: string) {
    super(`${what} not found: ${id}`);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}
