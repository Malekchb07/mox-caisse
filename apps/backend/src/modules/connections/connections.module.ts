import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Module,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request as HttpRequest, Response } from 'express';
import { z } from 'zod';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { OrdersModule } from '../orders/orders.module';
import { PrismaModule } from '../prisma/prisma.module';
import type { Viewer } from '../procurement/procurement.common';
import { ReportsModule } from '../reports/reports.module';
import { ApiKeysService, Caller } from './api-keys.service';
import { AssistantService } from './assistant.service';
import { ApiKeyDto, AssistantQuestionDto, AssistantSettingsDto, WebhookDto } from './connections.dto';
import { serveMcp } from './mcp';
import { OperationsService } from './operations.service';
import { WebhooksService } from './webhooks.service';

type Request = { user: Viewer };

/** Donner ou reprendre un accès aux données du magasin : au propriétaire seul. */
@ApiTags('connections')
@Controller('connections')
@UseGuards(RolesGuard)
@Roles('owner')
export class ConnectionsController {
  constructor(
    private readonly keys: ApiKeysService,
    private readonly webhooks: WebhooksService,
    private readonly assistant: AssistantService,
  ) {}

  @Get('keys')
  listKeys(@Req() { user }: Request) {
    return this.keys.list(user.companyId);
  }

  @Post('keys')
  createKey(@Req() { user }: Request, @Body() input: ApiKeyDto) {
    return this.keys.create(user, input);
  }

  @Delete('keys/:id')
  revokeKey(@Req() { user }: Request, @Param('id') id: string) {
    return this.keys.revoke(user.companyId, id);
  }

  @Get('webhooks')
  listWebhooks(@Req() { user }: Request) {
    return this.webhooks.list(user.companyId);
  }

  @Post('webhooks')
  createWebhook(@Req() { user }: Request, @Body() input: WebhookDto) {
    return this.webhooks.create(user, input);
  }

  @Put('webhooks/:id')
  updateWebhook(@Req() { user }: Request, @Param('id') id: string, @Body() input: WebhookDto) {
    return this.webhooks.update(user.companyId, id, input);
  }

  @Delete('webhooks/:id')
  removeWebhook(@Req() { user }: Request, @Param('id') id: string) {
    return this.webhooks.remove(user.companyId, id);
  }

  @Post('webhooks/:id/secret')
  renewSecret(@Req() { user }: Request, @Param('id') id: string) {
    return this.webhooks.renewSecret(user.companyId, id);
  }

  @Post('webhooks/:id/test')
  @HttpCode(204)
  testWebhook(@Req() { user }: Request, @Param('id') id: string) {
    return this.webhooks.test(user.companyId, id);
  }

  @Get('deliveries')
  deliveries(@Req() { user }: Request) {
    return this.webhooks.deliveries(user.companyId);
  }

  @Post('deliveries/:id/retry')
  @HttpCode(204)
  retry(@Req() { user }: Request, @Param('id') id: string) {
    return this.webhooks.retry(user.companyId, id);
  }

  @Get('claude')
  assistantState(@Req() { user }: Request) {
    return this.assistant.state(user.companyId);
  }

  @Put('claude')
  saveAssistant(@Req() { user }: Request, @Body() input: AssistantSettingsDto) {
    return this.assistant.save(user.companyId, input);
  }

  @Delete('claude')
  @HttpCode(204)
  removeAssistantKey(@Req() { user }: Request) {
    return this.assistant.removeKey(user.companyId);
  }

  @Post('claude/questions')
  ask(@Req() { user }: Request, @Body() input: AssistantQuestionDto) {
    return this.assistant.ask(user, input);
  }
}

type ToolRequest = HttpRequest & { caller: Caller };

/** « Authorization: Bearer mox_… » ou « X-Api-Key: mox_… ». N'ouvre que /v1 et /mcp. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly keys: ApiKeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ToolRequest>();
    const bearer = request.headers.authorization?.replace(/^Bearer\s+/i, '');
    request.caller = await this.keys.authenticate(bearer ?? request.get('x-api-key') ?? '');
    return true;
  }
}

type Values = Record<string, unknown>;
/** Une adresse ne porte que du texte. */
const withNumbers = (query: Values): Values =>
  Object.fromEntries(
    Object.entries(query).map(([key, value]) => [
      key,
      (key === 'page' || key === 'limit') && /^\d{1,9}$/.test(String(value)) ? Number(value) : value,
    ]),
  );

@ApiTags('v1')
@Controller('v1')
@UseGuards(ApiKeyGuard)
export class PublicApiController {
  constructor(private readonly operations: OperationsService) {}

  /** Mode d'emploi : ce que cette clé permet, avec le format de chaque demande. */
  @Get()
  about(@Req() { caller }: ToolRequest) {
    return {
      name: caller.name,
      scopes: [...caller.scopes],
      operations: this.operations.allowed(caller).map(([, operation]) => ({
        route: operation.route,
        title: operation.title,
        description: operation.description,
        input: z.toJSONSchema(operation.input),
      })),
    };
  }

  @Get('products')
  products(@Req() { caller }: ToolRequest, @Query() query: Values) {
    return this.operations.run('list_products', caller, withNumbers(query));
  }

  @Get('stock/low')
  lowStock(@Req() { caller }: ToolRequest, @Query() query: Values) {
    return this.operations.run('list_low_stock', caller, { ...query });
  }

  @Get('reports/sales')
  sales(@Req() { caller }: ToolRequest, @Query() query: Values) {
    return this.operations.run('sales_report', caller, withNumbers(query));
  }

  @Get('orders')
  orders(@Req() { caller }: ToolRequest, @Query() query: Values) {
    return this.operations.run('list_orders', caller, withNumbers(query));
  }

  @Get('delivery-zones')
  zones(@Req() { caller }: ToolRequest, @Query() query: Values) {
    return this.operations.run('list_delivery_zones', caller, { ...query });
  }

  @Post('orders')
  createOrder(@Req() { caller }: ToolRequest, @Body() body: Values) {
    return this.operations.run('create_order', caller, body);
  }

  @Post('orders/:externalId/cancel')
  @HttpCode(200)
  cancelOrder(@Req() { caller }: ToolRequest, @Param('externalId') externalId: string) {
    return this.operations.run('cancel_order', caller, { externalId });
  }
}

@ApiTags('mcp')
@Controller('mcp')
@UseGuards(ApiKeyGuard)
export class McpController {
  constructor(private readonly operations: OperationsService) {}

  @Get()
  read(@Req() request: ToolRequest, @Res() response: Response) {
    return serveMcp(this.operations, request.caller, request, response);
  }

  @Post()
  call(@Req() request: ToolRequest, @Res() response: Response) {
    return serveMcp(this.operations, request.caller, request, response);
  }
}

@Module({
  imports: [PrismaModule, OrdersModule, ReportsModule],
  controllers: [ConnectionsController, PublicApiController, McpController],
  providers: [ApiKeysService, ApiKeyGuard, OperationsService, WebhooksService, AssistantService],
})
export class ConnectionsModule {}
