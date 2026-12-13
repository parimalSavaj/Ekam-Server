import type { IKnowledgeBasesRepository } from "../../../infrastructure/repositories/knowledge-bases/knowledge-bases.repository.interface.js";
import type { ISourcesRepository } from "../../../infrastructure/repositories/sources/sources.repository.interface.js";
import { NotFoundError } from "../../../shared/core/api-error.js";
import { ListSourcesResponseDto, type ListSourcesRequestDto } from "./dtos/list-sources.dto.js";

export class ListSourcesUseCase {
  constructor(
    private readonly knowledgeBases: IKnowledgeBasesRepository,
    private readonly sources: ISourcesRepository,
  ) {}

  async execute(dto: ListSourcesRequestDto): Promise<ListSourcesResponseDto> {
    // Knowledge bases of other users look exactly like missing ones, so ids cannot be probed.
    const knowledgeBase = await this.knowledgeBases.findByIdInWorkspaceOfOwner(
      dto.knowledgeBaseId,
      dto.workspaceId,
      dto.userId,
    );
    if (!knowledgeBase) throw new NotFoundError("Knowledge base not found");

    // A page after the last one is simply empty. The totals tell the client which pages and types exist.
    const [sources, totals] = await Promise.all([
      this.sources.findPageByKnowledgeBaseId(knowledgeBase.id, dto.type, dto.pageSize, (dto.page - 1) * dto.pageSize),
      this.sources.findTotalsByKnowledgeBaseId(knowledgeBase.id),
    ]);
    return ListSourcesResponseDto.toResponse(sources, totals, { page: dto.page, pageSize: dto.pageSize, type: dto.type });
  }
}
