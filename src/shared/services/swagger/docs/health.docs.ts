import { ROUTE_PATHS } from "../../../constants/route-path.constants.js";

function readiness(description: string) {
  return {
    description,
    content: {
      "application/json": {
        schema: {
          allOf: [
            { $ref: "#/components/schemas/ApiResponse" },
            { type: "object", properties: { data: { $ref: "#/components/schemas/ReadinessResponse" } } },
          ],
        },
      },
    },
  };
}

export const healthDocs: Record<string, Record<string, unknown>> = {
  [ROUTE_PATHS.SYSTEM.HEALTH]: {
    get: {
      tags: ["System"],
      summary: "Check server liveness",
      description: "Confirms that the HTTP server is responding. It does not check the database or storage; see the readiness check.",
      security: [],
      responses: {
        "500": {
          description: "Unexpected server error",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ApiError" },
            },
          },
        },
        "200": {
          description: "Server is running",
          content: {
            "application/json": {
              schema: {
                allOf: [
                  { $ref: "#/components/schemas/ApiResponse" },
                  { type: "object", properties: { data: { $ref: "#/components/schemas/HealthResponse" } } },
                ],
              },
              example: { statusCode: 200, data: { status: "ok" } },
            },
          },
        },
      },
    },
  },
  [ROUTE_PATHS.SYSTEM.READY]: {
    get: {
      tags: ["System"],
      summary: "Check server readiness",
      description:
        "Checks the services the app needs: the database and file storage. Answers within a few seconds, and the result is used again for 5 seconds. " +
        "Use it to decide whether the server gets traffic or to raise an alert, not to restart the server.",
      security: [],
      responses: {
        "200": readiness("The server can work. With status degraded, storage is down and only adding and deleting files is affected"),
        "500": {
          description: "Unexpected server error",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        "503": readiness("The database is down, so the server cannot work"),
      },
    },
  },
};
