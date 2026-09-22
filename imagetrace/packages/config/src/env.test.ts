import { describe, expect, it } from "vitest";
import { EnvValidationError, parseServerEnv } from "./env";

const valid = {
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_SECRET: "x".repeat(32),
};

describe("parseServerEnv", () => {
  it("applies defaults", () => {
    const env = parseServerEnv(valid);
    expect(env.NODE_ENV).toBe("development");
    expect(env.STORAGE_DRIVER).toBe("local");
  });

  it("treats a blank optional value as unset", () => {
    const env = parseServerEnv({ ...valid, GOOGLE_APPLICATION_CREDENTIALS: "  " });
    expect(env.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();
  });

  it("rejects a non-postgres DATABASE_URL", () => {
    expect(() => parseServerEnv({ ...valid, DATABASE_URL: "mysql://x" })).toThrow(EnvValidationError);
  });

  it("does not leak values in the error message", () => {
    const secret = "mysql://user:SUPERSECRET@host/db";
    try {
      parseServerEnv({ ...valid, DATABASE_URL: secret });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain("SUPERSECRET");
    }
  });
});
