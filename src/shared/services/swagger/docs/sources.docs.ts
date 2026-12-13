import { ROUTE_PATHS } from "../../../constants/route-path.constants.js";
import { toOpenApiPath } from "../openapi-path.js";

// Source endpoints are protected by the Better Auth session cookie. A source is reachable only
// through a knowledge base in a workspace the signed-in user owns.
const security = [{ sessionCookie: [] }];

const workspaceIdParameter = {
  name: "workspaceId",
  in: "path",
  required: true,
  description: "Id of the workspace that holds the knowledge base",
  schema: { type: "string", format: "uuid" },
};

const knowledgeBaseIdParameter = {
  name: "knowledgeBaseId",
  in: "path",
  required: true,
  description: "Id of the knowledge base that holds the source",
  schema: { type: "string", format: "uuid" },
};

const pageParameter = {
  name: "page",
  in: "query",
  required: false,
  description: "Page number, starting at 1. A page after the last one is empty",
  schema: { type: "integer", minimum: 1, default: 1 },
};

const pageSizeParameter = {
  name: "pageSize",
  in: "query",
  required: false,
  description: "Sources per page",
  schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
};

const typeParameter = {
  name: "type",
  in: "query",
  required: false,
  description: "Only sources of this type. Leave it out for every type",
  schema: { type: "string", enum: ["pdf", "web_page", "text_file"] },
};

const idParameter = {
  name: "id",
  in: "path",
  required: true,
  description: "Source id",
  schema: { type: "string", format: "uuid" },
};

function success(description: string, schemaName: string) {
  return {
    description,
    content: {
      "application/json": {
        schema: {
          allOf: [
            { $ref: "#/components/schemas/ApiResponse" },
            { type: "object", properties: { data: { $ref: `#/components/schemas/${schemaName}` } } },
          ],
        },
      },
    },
  };
}

function failure(description: string) {
  return {
    description,
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
  };
}

const notSignedIn = failure("No valid session");
const knowledgeBaseNotFound = failure("The knowledge base does not exist in this workspace, or the workspace belongs to another user");
const sourceNotFound = failure("The source does not exist in this knowledge base, or the workspace belongs to another user");
const unexpected = failure("Unexpected server error");

export const sourcesDocs: Record<string, Record<string, unknown>> = {
  [toOpenApiPath(ROUTE_PATHS.SOURCES.BASE)]: {
    get: {
      tags: ["Sources"],
      summary: "List the sources of a knowledge base",
      description:
        "Returns one page of the sources of one of the signed-in user's knowledge bases, newest first, optionally of one type. " +
        "The summary counts the whole knowledge base, whatever page or type was asked for.",
      security,
      parameters: [workspaceIdParameter, knowledgeBaseIdParameter, pageParameter, pageSizeParameter, typeParameter],
      responses: {
        "200": success("One page of the knowledge base's sources", "ListSourcesResponse"),
        "400": failure("A malformed id, or a wrong page, page size or type"),
        "401": notSignedIn,
        "404": knowledgeBaseNotFound,
        "500": unexpected,
      },
    },
  },
  [toOpenApiPath(ROUTE_PATHS.SOURCES.WEB_PAGES)]: {
    post: {
      tags: ["Sources"],
      summary: "Add a web page",
      description:
        "Stores the address of a web page as a source with the status stored. The page is not opened or read yet. " +
        "The address must be public, and the same page can be added once per knowledge base: a #section at the end of the address does not make it a different page. " +
        "A knowledge base holds at most 200 sources, files and web pages together.",
      security,
      parameters: [workspaceIdParameter, knowledgeBaseIdParameter],
      requestBody: {
        required: true,
        content: { "application/json": { schema: { $ref: "#/components/schemas/CreateWebPageSourceRequest" } } },
      },
      responses: {
        "201": success("The new source", "SourceResponse"),
        "400": failure(
          "Invalid request, for example a missing address, an address that is not http or https, an address with a user name or password, an address over 2048 characters (also after normalizing), an address on a private network, a malformed id, or a body that is not valid JSON",
        ),
        "401": notSignedIn,
        "404": knowledgeBaseNotFound,
        "409": failure("The page is already in this knowledge base, or the knowledge base is full (200 sources)"),
        "500": unexpected,
      },
    },
  },
  [toOpenApiPath(ROUTE_PATHS.SOURCES.UPLOAD_URLS)]: {
    post: {
      tags: ["Sources"],
      summary: "Get upload links for files",
      description:
        "First step of adding files. Checks each file's name, type and size, and returns a short-lived link for every accepted file. " +
        "A file of 8 MiB or less gets kind single: the browser sends it straight to object storage with a multipart form, every returned field first, in the given order, and the file last in a field named file. " +
        "A bigger file gets kind multipart: the browser cuts it into parts of partSizeBytes (the last part can be shorter, at most 100 parts), sends each part to its link with PUT, keeps the ETag header of every answer, and then calls the complete endpoint. " +
        "Nothing is saved in the database yet and the file is not a source until it is confirmed. A file that is never confirmed is deleted by the storage's lifecycle rule. " +
        "A file that is rejected does not fail the request. Its entry carries the reason and no upload. " +
        "A user can send 30 of these requests per minute. Storage is checked before any link is given.",
      security,
      parameters: [workspaceIdParameter, knowledgeBaseIdParameter],
      requestBody: {
        required: true,
        content: { "application/json": { schema: { $ref: "#/components/schemas/CreateUploadUrlsRequest" } } },
      },
      responses: {
        "200": success("One entry per requested file, in the same order", "CreateUploadUrlsResponse"),
        "400": failure(
          "Invalid request, for example no files, more than 20 files, a file without a name or a size, a malformed id, or a body that is not valid JSON",
        ),
        "401": notSignedIn,
        "404": knowledgeBaseNotFound,
        "409": failure("The knowledge base is full (200 sources), so no link was given"),
        "429": failure("The user asked for upload links too often; wait a minute"),
        "500": unexpected,
        "503": failure("File storage is not available, so no link was given; the same request can work later"),
      },
    },
  },
  [toOpenApiPath(ROUTE_PATHS.SOURCES.COMPLETE_FILE_UPLOAD)]: {
    post: {
      tags: ["Sources"],
      summary: "Complete a big file upload",
      description:
        "Only for files whose upload links were returned as kind multipart. After the browser has sent every part, it lists each part number with the ETag header that storage answered with, " +
        "and storage joins the parts into one file in temporary storage. The file is not a source yet: it still has to be confirmed. " +
        "The server finds the upload by its id, so no storage ids are exchanged. If storage refuses the parts, the answer is 400 and the file has to be uploaded again.",
      security,
      parameters: [
        workspaceIdParameter,
        knowledgeBaseIdParameter,
        {
          name: "uploadId",
          in: "path",
          required: true,
          description: "Upload id from the upload links response",
          schema: { type: "string", format: "uuid" },
        },
      ],
      requestBody: {
        required: true,
        content: { "application/json": { schema: { $ref: "#/components/schemas/CompleteMultipartUploadRequest" } } },
      },
      responses: {
        "200": success("The id of the completed upload", "CompleteMultipartUploadResponse"),
        "400": failure(
          "Invalid request, for example no parts, more than 100 parts, the same part twice, a malformed id, or storage refused the parts (a wrong ETag, a missing part, or no upload in progress for this id)",
        ),
        "401": notSignedIn,
        "404": knowledgeBaseNotFound,
        "500": unexpected,
      },
    },
  },
  [toOpenApiPath(ROUTE_PATHS.SOURCES.CONFIRM_FILES)]: {
    post: {
      tags: ["Sources"],
      summary: "Confirm uploaded files",
      description:
        "Second step of adding files. For each upload, checks that the file arrived in storage, is within the size limit and that its content matches its type (a PDF must start with the PDF signature, a text file must not be binary). " +
        "A valid file is moved to its permanent place and saved as a source with the status stored. The file is not read or processed yet. " +
        "Every file has its own result, so one bad file does not stop the others: a file that cannot be added has an error message and no source. " +
        "When the knowledge base is full (200 sources), the file stays in temporary storage with retryable true, so it can be confirmed after another source is deleted. " +
        "It is safe to send the same request again, for example when the answer was lost: an upload that was already confirmed answers with the source it became, never with a second one.",
      security,
      parameters: [workspaceIdParameter, knowledgeBaseIdParameter],
      requestBody: {
        required: true,
        content: { "application/json": { schema: { $ref: "#/components/schemas/ConfirmFileUploadsRequest" } } },
      },
      responses: {
        "200": success("One result per file, in the same order", "ConfirmFileUploadsResponse"),
        "400": failure(
          "Invalid request, for example no files, more than 20 files, the same upload listed twice, a malformed id, or a body that is not valid JSON",
        ),
        "401": notSignedIn,
        "404": knowledgeBaseNotFound,
        "500": unexpected,
      },
    },
  },
  [toOpenApiPath(ROUTE_PATHS.SOURCES.FILE_UPLOAD_BY_ID)]: {
    delete: {
      tags: ["Sources"],
      summary: "Cancel an upload",
      description:
        "Deletes a file that was uploaded but not confirmed. A big file that is still being sent in parts is cancelled too, so its parts do not stay in storage. It succeeds even when the file is already gone, for example when it was cancelled before or has expired.",
      security,
      parameters: [
        workspaceIdParameter,
        knowledgeBaseIdParameter,
        {
          name: "uploadId",
          in: "path",
          required: true,
          description: "Upload id from the upload links response",
          schema: { type: "string", format: "uuid" },
        },
      ],
      responses: {
        "200": success("The id of the cancelled upload", "CancelFileUploadResponse"),
        "400": failure("A malformed id"),
        "401": notSignedIn,
        "404": knowledgeBaseNotFound,
        "500": unexpected,
      },
    },
  },
  [toOpenApiPath(ROUTE_PATHS.SOURCES.BY_ID)]: {
    delete: {
      tags: ["Sources"],
      summary: "Delete a source",
      description: "Permanently deletes a source and, for a file, its stored copy. This cannot be undone.",
      security,
      parameters: [workspaceIdParameter, knowledgeBaseIdParameter, idParameter],
      responses: {
        "200": success("The id of the deleted source", "DeleteSourceResponse"),
        "400": failure("A malformed id"),
        "401": notSignedIn,
        "404": sourceNotFound,
        "500": unexpected,
      },
    },
  },
};
