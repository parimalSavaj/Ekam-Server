import type { NextFunction, Request, Response } from "express";
import { HTTP_STATUS } from "../../../shared/constants/status-code.constants.js";
import { ApiResponse } from "../../../shared/core/api-response.js";
import type { CancelFileUploadUseCase } from "../application/cancel-file-upload.use-case.js";
import type { CompleteMultipartUploadUseCase } from "../application/complete-multipart-upload.use-case.js";
import type { ConfirmFileUploadsUseCase } from "../application/confirm-file-uploads.use-case.js";
import type { CreateUploadUrlsUseCase } from "../application/create-upload-urls.use-case.js";
import type { CreateWebPageSourceUseCase } from "../application/create-web-page-source.use-case.js";
import type { DeleteSourceUseCase } from "../application/delete-source.use-case.js";
import { CancelFileUploadRequestDto } from "../application/dtos/cancel-file-upload.dto.js";
import { CompleteMultipartUploadRequestDto } from "../application/dtos/complete-multipart-upload.dto.js";
import { ConfirmFileUploadsRequestDto } from "../application/dtos/confirm-file-uploads.dto.js";
import { CreateUploadUrlsRequestDto } from "../application/dtos/create-upload-urls.dto.js";
import { CreateWebPageSourceRequestDto } from "../application/dtos/create-web-page-source.dto.js";
import { DeleteSourceRequestDto } from "../application/dtos/delete-source.dto.js";
import { ListSourcesRequestDto } from "../application/dtos/list-sources.dto.js";
import type { ListSourcesUseCase } from "../application/list-sources.use-case.js";

export class SourcesController {
  constructor(
    private readonly listSourcesUseCase: ListSourcesUseCase,
    private readonly createWebPageSourceUseCase: CreateWebPageSourceUseCase,
    private readonly createUploadUrlsUseCase: CreateUploadUrlsUseCase,
    private readonly completeMultipartUploadUseCase: CompleteMultipartUploadUseCase,
    private readonly confirmFileUploadsUseCase: ConfirmFileUploadsUseCase,
    private readonly cancelFileUploadUseCase: CancelFileUploadUseCase,
    private readonly deleteSourceUseCase: DeleteSourceUseCase,
  ) {}

  listSources = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = ListSourcesRequestDto.fromRequest(req);
      const result = await this.listSourcesUseCase.execute(dto);
      res.status(HTTP_STATUS.OK).json(new ApiResponse(HTTP_STATUS.OK, result));
    } catch (error) {
      next(error);
    }
  };

  createWebPageSource = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = CreateWebPageSourceRequestDto.fromRequest(req);
      const result = await this.createWebPageSourceUseCase.execute(dto);
      res.status(HTTP_STATUS.CREATED).json(new ApiResponse(HTTP_STATUS.CREATED, result));
    } catch (error) {
      next(error);
    }
  };

  createUploadUrls = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = CreateUploadUrlsRequestDto.fromRequest(req);
      const result = await this.createUploadUrlsUseCase.execute(dto);
      res.status(HTTP_STATUS.OK).json(new ApiResponse(HTTP_STATUS.OK, result));
    } catch (error) {
      next(error);
    }
  };

  completeMultipartUpload = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = CompleteMultipartUploadRequestDto.fromRequest(req);
      const result = await this.completeMultipartUploadUseCase.execute(dto);
      res.status(HTTP_STATUS.OK).json(new ApiResponse(HTTP_STATUS.OK, result));
    } catch (error) {
      next(error);
    }
  };

  confirmFileUploads = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = ConfirmFileUploadsRequestDto.fromRequest(req);
      const result = await this.confirmFileUploadsUseCase.execute(dto);
      res.status(HTTP_STATUS.OK).json(new ApiResponse(HTTP_STATUS.OK, result));
    } catch (error) {
      next(error);
    }
  };

  cancelFileUpload = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = CancelFileUploadRequestDto.fromRequest(req);
      const result = await this.cancelFileUploadUseCase.execute(dto);
      res.status(HTTP_STATUS.OK).json(new ApiResponse(HTTP_STATUS.OK, result));
    } catch (error) {
      next(error);
    }
  };

  deleteSource = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = DeleteSourceRequestDto.fromRequest(req);
      const result = await this.deleteSourceUseCase.execute(dto);
      res.status(HTTP_STATUS.OK).json(new ApiResponse(HTTP_STATUS.OK, result));
    } catch (error) {
      next(error);
    }
  };
}
