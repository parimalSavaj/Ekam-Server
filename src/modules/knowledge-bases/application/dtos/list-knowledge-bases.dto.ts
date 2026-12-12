import type { Request } from "express";

export class ListKnowledgeBasesRequestDto {
  readonly userId: string;
  readonly workspaceId: string;
  /** Starts at 1. */
  readonly page: number;
  readonly pageSize: number;

  private constructor(props: { userId: string; workspaceId: string; page: number; pageSize: number }) {
    this.userId = props.userId;
    this.workspaceId = props.workspaceId;
    this.page = props.page;
    this.pageSize = props.pageSize;
  }

  static fromRequest(req: Request): ListKnowledgeBasesRequestDto {
    const userId = req.user?.userId;
    if (userId === undefined) throw new Error("Authenticated user is missing from the request");
    // Params and query have already been validated by the list schemas, which also fill in the query defaults.
    const params = req.params as { workspaceId: string };
    const query = req.query as unknown as { page: number; pageSize: number };
    return new ListKnowledgeBasesRequestDto({
      userId,
      workspaceId: params.workspaceId,
      page: query.page,
      pageSize: query.pageSize,
    });
  }
}

type KnowledgeBaseItem = {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

export class ListKnowledgeBasesResponseDto {
  readonly knowledgeBases: readonly KnowledgeBaseItem[];
  readonly page: number;
  readonly pageSize: number;
  /** Knowledge bases in the whole workspace, not only on this page. */
  readonly total: number;

  private constructor(props: {
    knowledgeBases: readonly KnowledgeBaseItem[];
    page: number;
    pageSize: number;
    total: number;
  }) {
    this.knowledgeBases = props.knowledgeBases;
    this.page = props.page;
    this.pageSize = props.pageSize;
    this.total = props.total;
  }

  static toResponse(
    knowledgeBases: readonly {
      id: string;
      workspaceId: string;
      name: string;
      description: string | null;
      createdAt: Date;
      updatedAt: Date;
    }[],
    pagination: { page: number; pageSize: number; total: number },
  ): ListKnowledgeBasesResponseDto {
    return new ListKnowledgeBasesResponseDto({
      knowledgeBases: knowledgeBases.map(knowledgeBase => ({
        id: knowledgeBase.id,
        workspaceId: knowledgeBase.workspaceId,
        name: knowledgeBase.name,
        description: knowledgeBase.description,
        createdAt: knowledgeBase.createdAt.toISOString(),
        updatedAt: knowledgeBase.updatedAt.toISOString(),
      })),
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: pagination.total,
    });
  }
}
