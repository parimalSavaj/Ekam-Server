import { z } from "zod";
import { MAX_MULTIPART_PARTS } from "../../../infrastructure/external-services/storage/storage.types.js";

// Messages are returned to the client as-is, so they are written for people.
const knowledgeBaseParams = z.object({
  workspaceId: z.uuid({ error: "Workspace id is not valid." }),
  knowledgeBaseId: z.uuid({ error: "Knowledge base id is not valid." }),
});

const sourceParams = z.object({
  workspaceId: z.uuid({ error: "Workspace id is not valid." }),
  knowledgeBaseId: z.uuid({ error: "Knowledge base id is not valid." }),
  id: z.uuid({ error: "Source id is not valid." }),
});

const urlError = "Enter a full web address that starts with http:// or https://.";

const urlLengthError = "The web address must be 2048 characters or fewer.";
const MAX_URL_LENGTH = 2048;

// The address is only stored at intake, never opened. It is normalized (for example a missing
// path becomes "/") so the same page is always saved the same way.
const webPageUrl = z
  .string({ error: urlError })
  .trim()
  .min(1, urlError)
  .max(MAX_URL_LENGTH, urlLengthError)
  .transform((value, ctx) => {
    if (!URL.canParse(value)) {
      ctx.addIssue({ code: "custom", message: urlError });
      return z.NEVER;
    }
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: urlError });
      return z.NEVER;
    }
    if (url.username !== "" || url.password !== "") {
      ctx.addIssue({ code: "custom", message: "The web address must not contain a user name or password." });
      return z.NEVER;
    }
    // Normalizing writes letters outside English as longer codes, so the length is checked again.
    if (url.href.length > MAX_URL_LENGTH) {
      ctx.addIssue({ code: "custom", message: urlLengthError });
      return z.NEVER;
    }
    return url.href;
  });

// One request carries a handful of files, so the JSON body stays well under the 10 kb limit.
const MAX_FILES_PER_REQUEST = 20;
const fileNameError = "Each file needs a name of 255 characters or fewer.";

const uploadUrlFile = z.object(
  {
    name: z.string({ error: fileNameError }).min(1, fileNameError).max(255, fileNameError),
    sizeBytes: z
      .number({ error: "Each file needs a size in bytes." })
      .int("Each file needs a size in bytes.")
      .nonnegative("Each file needs a size in bytes."),
  },
  { error: "Each file needs a name and a size." },
);

const confirmFile = z.object(
  {
    uploadId: z.uuid({ error: "Upload id is not valid." }),
    name: z.string({ error: fileNameError }).min(1, fileNameError).max(255, fileNameError),
  },
  { error: "Each file needs an upload id and a name." },
);

const cancelUploadParams = z.object({
  workspaceId: z.uuid({ error: "Workspace id is not valid." }),
  knowledgeBaseId: z.uuid({ error: "Knowledge base id is not valid." }),
  uploadId: z.uuid({ error: "Upload id is not valid." }),
});

// A big file is cut into at most MAX_MULTIPART_PARTS parts (see CreateUploadUrlsUseCase and
// storage.types.ts), so the request that lists them stays small.
const partsError = `Send the number and ETag of every uploaded part (at most ${MAX_MULTIPART_PARTS}).`;

const completedPart = z.object(
  {
    partNumber: z
      .number({ error: partsError })
      .int(partsError)
      .min(1, partsError)
      .max(MAX_MULTIPART_PARTS, partsError),
    etag: z.string({ error: partsError }).trim().min(1, partsError).max(256, partsError),
  },
  { error: partsError },
);

export const listSourcesParamsSchema = knowledgeBaseParams;
export const createWebPageSourceParamsSchema = knowledgeBaseParams;
export const createUploadUrlsParamsSchema = knowledgeBaseParams;
export const confirmFileUploadsParamsSchema = knowledgeBaseParams;
export const cancelFileUploadParamsSchema = cancelUploadParams;
export const completeMultipartUploadParamsSchema = cancelUploadParams;
export const deleteSourceParamsSchema = sourceParams;

const pageError = "Page must be a whole number of 1 or more.";
const pageSizeError = "Page size must be a whole number from 1 to 100.";

export const listSourcesQuerySchema = z.object({
  page: z.coerce.number({ error: pageError }).int(pageError).min(1, pageError).default(1),
  pageSize: z.coerce.number({ error: pageSizeError }).int(pageSizeError).min(1, pageSizeError).max(100, pageSizeError).default(20),
  type: z.enum(["pdf", "web_page", "text_file"], { error: "Type must be pdf, web_page or text_file." }).optional(),
});

export const createUploadUrlsBodySchema = z.object(
  {
    files: z
      .array(uploadUrlFile, { error: "Send a list of files." })
      .min(1, "Choose at least one file.")
      .max(MAX_FILES_PER_REQUEST, `Upload at most ${MAX_FILES_PER_REQUEST} files at a time.`),
  },
  { error: "Request body must be a JSON object with a list of files." },
);

export const completeMultipartUploadBodySchema = z.object(
  {
    parts: z
      .array(completedPart, { error: partsError })
      .min(1, partsError)
      .max(MAX_MULTIPART_PARTS, partsError)
      .refine(parts => new Set(parts.map(part => part.partNumber)).size === parts.length, "Each part can only be listed once."),
  },
  { error: "Request body must be a JSON object with a list of parts." },
);

export const confirmFileUploadsBodySchema = z.object(
  {
    files: z
      .array(confirmFile, { error: "Send a list of files." })
      .min(1, "Choose at least one file.")
      .max(MAX_FILES_PER_REQUEST, `Confirm at most ${MAX_FILES_PER_REQUEST} files at a time.`)
      .refine(files => new Set(files.map(file => file.uploadId)).size === files.length, "Each upload can only be listed once."),
  },
  { error: "Request body must be a JSON object with a list of files." },
);

export const createWebPageSourceBodySchema = z.object(
  { url: webPageUrl },
  { error: "Request body must be a JSON object with a web address." },
);
