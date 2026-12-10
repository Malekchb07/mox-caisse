import { createParamDecorator, ExecutionContext } from '@nestjs/common';

import { REGISTER_HEADER } from './cash-registers.service';

/**
 * Caisse demandée par le poste : en-tête `X-Cash-Register-Id`, ou paramètre
 * `registerId` de l'URL (vues de supervision). Validée ensuite par
 * CashRegistersService.resolve contre l'établissement de l'utilisateur.
 */
export const RequestedRegister = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<{
    headers: Record<string, string | string[] | undefined>;
    query: Record<string, unknown>;
  }>();
  const header = request.headers[REGISTER_HEADER];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const fromQuery = typeof request.query.registerId === 'string' ? request.query.registerId : undefined;
  const value = (fromQuery ?? fromHeader)?.trim();
  return value ? value.slice(0, 64) : null;
});

/**
 * Caisse demandée explicitement dans l'URL (`?registerId=`) pour les vues de
 * supervision. L'en-tête du poste est ignoré : un rapport consulté depuis un
 * poste couvre tout l'établissement sauf filtre explicite.
 */
export const QueryRegister = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<{ query: Record<string, unknown> }>();
  const value = typeof request.query.registerId === 'string' ? request.query.registerId.trim() : '';
  return value ? value.slice(0, 64) : null;
});
