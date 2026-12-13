import type { Request } from "express";
import type { SourceStatus } from "../../../../domain/enums/source-status.enum.js";
import { SourceType } from "../../../../domain/enums/source-type.enum.js";

export class ListSourcesRequestDto {
  readonly userId: string;
  readonly workspaceId: string;
  readonly knowledgeBaseId: string;
  /** Starts at 1. */
  readonly page: number;
  readonly pageSize: number;
  /** Null lists every type. */
  readonly type: SourceType | null;

  private constructor(props: {
    userId: string;
    workspaceId: string;
    knowledgeBaseId: string;
    page: number;
    pageSize: number;
    type: SourceType | null;
  }) {
    this.userId = props.userId;
    this.workspaceId = props.workspaceId;
    this.knowledgeBaseId = props.knowledgeBaseId;
    this.page = props.page;
    this.pageSize = props.pageSize;
    this.type = props.type;
  }

  static fromRequest(req: Request): ListSourcesRequestDto {
    const userId = req.user?.userId;
    if (userId === undefined) throw new Error("Authenticated user is missing from the request");
    // Params and query have already been validated by the list schemas, which also fill in the query defaults.
    const params = req.params as { workspaceId: string; knowledgeBaseId: string };
    const query = req.query as unknown as { page: number; pageSize: number; type?: SourceType };
    return new ListSourcesRequestDto({
      userId,
      workspaceId: params.workspaceId,
      knowledgeBaseId: params.knowledgeBaseId,
      page: query.page,
      pageSize: query.pageSize,
      type: query.type ?? null,
    });
  }
}

type SourceItem = {
  id: string;
  knowledgeBaseId: string;
  type: SourceType;
  name: string;
  url: string | null;
  sizeBytes: number | null;
  contentType: string | null;
  status: SourceStatus;
  createdAt: string;
  updatedAt: string;
};

/** The whole knowledge base, whatever page or type was asked for. */
type SourcesSummary = {
  total: number;
  totalSizeBytes: number;
  countByType: Record<SourceType, number>;
};

export class ListSourcesResponseDto {
  readonly sources: readonly SourceItem[];
  readonly page: number;
  readonly pageSize: number;
  /** Sources on all pages of this list: of the requested type, or of every type. */
  readonly total: number;
  readonly summary: SourcesSummary;

  private constructor(props: {
    sources: readonly SourceItem[];
    page: number;
    pageSize: number;
    total: number;
    summary: SourcesSummary;
  }) {
    this.sources = props.sources;
    this.page = props.page;
    this.pageSize = props.pageSize;
    this.total = props.total;
    this.summary = props.summary;
  }

  static toResponse(
    sources: readonly {
      id: string;
      knowledgeBaseId: string;
      type: SourceType;
      name: string;
      url: string | null;
      sizeBytes: number | null;
      contentType: string | null;
      status: SourceStatus;
      createdAt: Date;
      updatedAt: Date;
    }[],
    totals: readonly { type: SourceType; count: number; sizeBytes: number }[],
    list: { page: number; pageSize: number; type: SourceType | null },
  ): ListSourcesResponseDto {
    const countOf = (type: SourceType) => totals.find(entry => entry.type === type)?.count ?? 0;
    const summary: SourcesSummary = {
      total: totals.reduce((sum, entry) => sum + entry.count, 0),
      totalSizeBytes: totals.reduce((sum, entry) => sum + entry.sizeBytes, 0),
      countByType: { pdf: countOf(SourceType.PDF), web_page: countOf(SourceType.WEB_PAGE), text_file: countOf(SourceType.TEXT_FILE) },
    };
    return new ListSourcesResponseDto({
      sources: sources.map(source => ({
        id: source.id,
        knowledgeBaseId: source.knowledgeBaseId,
        type: source.type,
        name: source.name,
        url: source.url,
        sizeBytes: source.sizeBytes,
        contentType: source.contentType,
        status: source.status,
        createdAt: source.createdAt.toISOString(),
        updatedAt: source.updatedAt.toISOString(),
      })),
      page: list.page,
      pageSize: list.pageSize,
      total: list.type === null ? summary.total : countOf(list.type),
      summary,
    });
  }
}
