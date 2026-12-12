import { z } from "zod";

// Trimming removes normal spaces only. A name also needs one character people can see, so zero-width
// characters and blank fillers alone are refused. Next to visible text they stay allowed, because some
// emoji and Indian scripts need them.
const VISIBLE_CHARACTER = /[^\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u;
// Line breaks, tabs and the null character, which PostgreSQL cannot store.
const CONTROL_CHARACTER = /\p{Cc}/u;

// Messages are returned to the client as-is, so they are written for people.
const workspaceName = z
  .string({ error: "Enter a workspace name." })
  .trim()
  .min(1, "Enter a workspace name.")
  .max(100, "Workspace name must be 100 characters or fewer.")
  .refine(name => VISIBLE_CHARACTER.test(name), "Enter a workspace name.")
  .refine(name => !CONTROL_CHARACTER.test(name), "Workspace name cannot contain line breaks or other control characters.");

const workspaceIdParams = z.object({
  id: z.uuid({ error: "Workspace id is not valid." }),
});

export const createWorkspaceBodySchema = z.object(
  { name: workspaceName },
  { error: "Request body must be a JSON object with a workspace name." },
);

export const updateWorkspaceBodySchema = z.object(
  { name: workspaceName },
  { error: "Request body must be a JSON object with a workspace name." },
);

export const getWorkspaceParamsSchema = workspaceIdParams;
export const updateWorkspaceParamsSchema = workspaceIdParams;
export const deleteWorkspaceParamsSchema = workspaceIdParams;
