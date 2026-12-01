import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { diskStorage } from 'multer';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { getProductImageDirectory } from './product-images.storage';
import { CreateProductDto, UpdateProductDto } from './products.dto';
import { ProductsService } from './products.service';

const imageExtensions: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

type AuthenticatedRequest = { user: { companyId: string; id: string } };

@ApiTags('products')
@ApiBearerAuth()
@Controller('products')
@UseGuards(RolesGuard)
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.productsService.findAll(request.user.companyId);
  }

  @Roles('seller', 'manager', 'owner')
  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() payload: CreateProductDto) {
    return this.productsService.create(request.user.companyId, request.user.id, payload);
  }

  @Roles('seller', 'manager', 'owner')
  @Patch(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() payload: UpdateProductDto,
  ) {
    return this.productsService.update(request.user.companyId, id, payload);
  }

  @Roles('seller', 'manager', 'owner')
  @Post(':id/image')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('image', {
      storage: diskStorage({
        destination: (_request, _file, callback) => callback(null, getProductImageDirectory()),
        filename: (_request, file, callback) => {
          const extension = imageExtensions[file.mimetype];
          if (!extension) {
            callback(new BadRequestException('Formats acceptés : JPEG, PNG ou WebP.'), '');
            return;
          }
          callback(null, `${randomUUID()}.${extension}`);
        },
      }),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
      fileFilter: (_request, file, callback) => {
        if (!imageExtensions[file.mimetype]) {
          callback(new BadRequestException('Formats acceptés : JPEG, PNG ou WebP.'), false);
          return;
        }
        callback(null, true);
      },
    }),
  )
  uploadImage(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file)
      throw new BadRequestException('Sélectionnez une image JPEG, PNG ou WebP de moins de 5 Mo.');
    return this.productsService.setImage(request.user.companyId, id, file);
  }

  @Roles('seller', 'manager', 'owner')
  @Delete(':id/image')
  removeImage(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number) {
    return this.productsService.removeImage(request.user.companyId, id);
  }

  @Roles('seller', 'manager', 'owner')
  @Delete(':id')
  async remove(@Req() request: AuthenticatedRequest, @Param('id', ParseIntPipe) id: number) {
    await this.productsService.remove(request.user.companyId, id);
    return { deleted: true };
  }
}
