import { featureSchemas } from "./schemas/index.js";

export const swaggerSchemas: Record<string, Record<string, unknown>> = {
  ApiResponse: {
    type: "object",
    required: ["statusCode", "data"],
    properties: {
      statusCode: { type: "integer", example: 200 },
      data: { type: "object", example: { status: "ok" } },
    },
  },
  ApiError: {
    type: "object",
    required: ["statusCode", "message"],
    properties: {
      statusCode: { type: "integer", example: 500 },
      message: { type: "string", example: "Internal server error" },
      requestId: {
        type: "string",
        description: "Only with status 500 and above. The same id is in the server's logs and in the X-Request-Id header of every answer.",
        example: "9f3aecc930fc",
      },
    },
  },
  ...featureSchemas,
};
