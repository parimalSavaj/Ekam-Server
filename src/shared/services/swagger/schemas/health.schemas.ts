export const healthSchemas: Record<string, Record<string, unknown>> = {
  HealthResponse: {
    type: "object",
    required: ["status"],
    properties: { status: { type: "string", enum: ["ok"], example: "ok" } },
  },
  ReadinessResponse: {
    type: "object",
    required: ["status", "checks"],
    properties: {
      status: {
        type: "string",
        enum: ["ready", "degraded", "unavailable"],
        description: "degraded: storage is down, so only adding and deleting files is affected. unavailable: the database is down.",
        example: "ready",
      },
      checks: {
        type: "object",
        required: ["database", "storage"],
        properties: {
          database: { type: "string", enum: ["ok", "down"], example: "ok" },
          storage: { type: "string", enum: ["ok", "down"], example: "ok" },
        },
      },
    },
  },
};
