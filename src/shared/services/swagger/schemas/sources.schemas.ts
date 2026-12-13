export const sourcesSchemas: Record<string, Record<string, unknown>> = {
  // Shared by the web page response, the confirmed files and each item of the list response.
  SourceResponse: {
    type: "object",
    required: ["id", "knowledgeBaseId", "type", "name", "url", "sizeBytes", "contentType", "status", "createdAt", "updatedAt"],
    properties: {
      id: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
      knowledgeBaseId: { type: "string", format: "uuid", example: "0192f5a0-1b2c-7d4b-8a21-5e6f7a8b9c0d" },
      type: { type: "string", enum: ["pdf", "web_page", "text_file"], example: "pdf" },
      name: {
        type: "string",
        description: "The file name for files, the web address for web pages.",
        example: "employee-handbook.pdf",
      },
      url: {
        type: "string",
        format: "uri",
        nullable: true,
        description: "Web pages only; null for files.",
        example: null,
      },
      sizeBytes: { type: "integer", nullable: true, description: "Files only; null for web pages.", example: 482113 },
      contentType: { type: "string", nullable: true, description: "Files only; null for web pages.", example: "application/pdf" },
      status: {
        type: "string",
        enum: ["stored", "processing", "ready", "failed"],
        description: "Sources are only stored for now, so every source has the status stored.",
        example: "stored",
      },
      createdAt: { type: "string", format: "date-time", example: "2026-10-31T09:30:00.000Z" },
      updatedAt: { type: "string", format: "date-time", example: "2026-10-31T09:30:00.000Z" },
    },
  },
  ListSourcesResponse: {
    type: "object",
    required: ["sources", "page", "pageSize", "total", "summary"],
    properties: {
      sources: { type: "array", items: { $ref: "#/components/schemas/SourceResponse" } },
      page: { type: "integer", example: 1 },
      pageSize: { type: "integer", example: 20 },
      total: { type: "integer", description: "Sources on all pages of this list: of the requested type, or of every type", example: 34 },
      summary: {
        type: "object",
        description: "The whole knowledge base, whatever page or type was asked for",
        required: ["total", "totalSizeBytes", "countByType"],
        properties: {
          total: { type: "integer", example: 34 },
          totalSizeBytes: { type: "integer", format: "int64", description: "Size of all stored files", example: 48211300 },
          countByType: {
            type: "object",
            required: ["pdf", "web_page", "text_file"],
            properties: {
              pdf: { type: "integer", example: 20 },
              web_page: { type: "integer", example: 10 },
              text_file: { type: "integer", example: 4 },
            },
          },
        },
      },
    },
  },
  CreateWebPageSourceRequest: {
    type: "object",
    required: ["url"],
    properties: {
      url: {
        type: "string",
        format: "uri",
        maxLength: 2048,
        description: "An http or https address. It must be a public address. It is stored as given (normalized) and not opened yet.",
        example: "https://example.com/docs/getting-started",
      },
    },
  },
  CreateUploadUrlsRequest: {
    type: "object",
    required: ["files"],
    properties: {
      files: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        description: "The files the user chose. The type is taken from the file extension.",
        items: {
          type: "object",
          required: ["name", "sizeBytes"],
          properties: {
            name: { type: "string", maxLength: 255, example: "employee-handbook.pdf" },
            sizeBytes: { type: "integer", minimum: 0, example: 482113 },
          },
        },
      },
    },
  },
  CreateUploadUrlsResponse: {
    type: "object",
    required: ["files"],
    properties: {
      files: {
        type: "array",
        description: "One entry per requested file, in the order they were sent.",
        items: {
          type: "object",
          required: ["name", "upload", "error"],
          properties: {
            name: { type: "string", description: "The name as it was sent.", example: "employee-handbook.pdf" },
            upload: {
              nullable: true,
              description: "Where and how to upload the file. Null when the file was rejected. The kind tells which way to upload.",
              oneOf: [
                {
                  type: "object",
                  description: "A file of 8 MiB or less, sent in one request.",
                  required: ["kind", "uploadId", "url", "fields"],
                  properties: {
                    kind: { type: "string", enum: ["single"], example: "single" },
                    uploadId: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
                    url: { type: "string", format: "uri", example: "http://localhost:9000/ekam-local" },
                    fields: {
                      type: "object",
                      description: "Form fields to send before the file, in the given order.",
                      additionalProperties: { type: "string" },
                    },
                  },
                },
                {
                  type: "object",
                  description: "A bigger file, cut into parts and sent part by part.",
                  required: ["kind", "uploadId", "partSizeBytes", "parts"],
                  properties: {
                    kind: { type: "string", enum: ["multipart"], example: "multipart" },
                    uploadId: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
                    partSizeBytes: {
                      type: "integer",
                      description: "Size of every part except the last, which can be shorter.",
                      example: 8388608,
                    },
                    parts: {
                      type: "array",
                      description: "One link per part, in order. Send part n (bytes (n-1)*partSizeBytes up to n*partSizeBytes) with PUT.",
                      items: {
                        type: "object",
                        required: ["partNumber", "url"],
                        properties: {
                          partNumber: { type: "integer", minimum: 1, maximum: 100, example: 1 },
                          url: { type: "string", format: "uri", example: "http://localhost:9000/ekam-local/tmp/0192f5a0/0192f5a1?partNumber=1&uploadId=abc" },
                        },
                      },
                    },
                  },
                },
              ],
            },
            error: {
              type: "string",
              nullable: true,
              description: "Why the file was rejected. Null when it can be uploaded.",
              example: null,
            },
          },
        },
      },
    },
  },
  CompleteMultipartUploadRequest: {
    type: "object",
    required: ["parts"],
    properties: {
      parts: {
        type: "array",
        minItems: 1,
        maxItems: 100,
        description: "Every part that was sent, with the ETag header storage answered with.",
        items: {
          type: "object",
          required: ["partNumber", "etag"],
          properties: {
            partNumber: { type: "integer", minimum: 1, maximum: 100, example: 1 },
            etag: { type: "string", maxLength: 256, example: "\"9b2cf535f27731c974343645a3985328\"" },
          },
        },
      },
    },
  },
  CompleteMultipartUploadResponse: {
    type: "object",
    required: ["uploadId"],
    properties: {
      uploadId: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
    },
  },
  ConfirmFileUploadsRequest: {
    type: "object",
    required: ["files"],
    properties: {
      files: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: {
          type: "object",
          required: ["uploadId", "name"],
          properties: {
            uploadId: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
            name: { type: "string", maxLength: 255, description: "The file name, as in the upload links request.", example: "employee-handbook.pdf" },
          },
        },
      },
    },
  },
  ConfirmFileUploadsResponse: {
    type: "object",
    required: ["files"],
    properties: {
      files: {
        type: "array",
        description: "One result per file, in the order they were sent.",
        items: {
          type: "object",
          required: ["uploadId", "source", "error", "retryable"],
          properties: {
            uploadId: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
            source: {
              allOf: [{ $ref: "#/components/schemas/SourceResponse" }],
              nullable: true,
              description: "The source made from this upload, now or by an earlier confirm. Its id is the upload id. Null when the file could not be added.",
            },
            error: {
              type: "string",
              nullable: true,
              description: "Why the file could not be added, for example that the upload expired. Null when it was added.",
              example: null,
            },
            retryable: {
              type: "boolean",
              description: "True when the problem was temporary, or the knowledge base is full, and the file is still in storage, so the same upload can be confirmed again. False when it was added or has to be uploaded again.",
              example: false,
            },
          },
        },
      },
    },
  },
  CancelFileUploadResponse: {
    type: "object",
    required: ["uploadId"],
    properties: {
      uploadId: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
    },
  },
  DeleteSourceResponse: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string", format: "uuid", example: "0192f5a1-7c3e-7d4b-8a21-5e6f7a8b9c0d" },
    },
  },
};
