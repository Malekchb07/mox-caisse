import { HttpException, Logger } from '@nestjs/common';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { today } from '../procurement/procurement.common';
import type { Caller } from './api-keys.service';
import type { OperationsService } from './operations.service';

const logger = new Logger('Mcp');

/** Un message prévu se montre ; une panne interne ne sort pas du serveur. */
export function failureText(error: unknown): string {
  if (!(error instanceof HttpException)) {
    logger.error(error instanceof Error ? error.stack : String(error));
    return 'La caisse a rencontré une erreur. Réessayez.';
  }
  const response = error.getResponse();
  const message = typeof response === 'string' ? response : (response as { message?: unknown }).message;
  return Array.isArray(message) ? message.join(' ; ') : String(message ?? error.message);
}

function serverFor(operations: OperationsService, caller: Caller): McpServer {
  const server = new McpServer(
    { name: 'moxcaisse', version: '1.0.0' },
    {
      instructions: `Caisse d’un magasin en Tunisie. Montants en dinars (TND). Aujourd’hui : ${today()}, heure de Tunis.`,
    },
  );
  for (const [name, operation] of operations.allowed(caller)) {
    server.registerTool(
      name,
      {
        title: operation.title,
        description: operation.description,
        inputSchema: operation.input,
        annotations: {
          readOnlyHint: !operation.writes,
          destructiveHint: name === 'cancel_order',
          openWorldHint: false,
        },
      },
      async (input: unknown) => {
        try {
          const result = await operations.run(name, caller, input);
          return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: failureText(error) }] };
        }
      },
    );
  }
  return server;
}

/**
 * Connexion MCP : Claude et d'autres assistants y trouvent les opérations permises par la clé.
 * Rien n'est gardé entre deux demandes. La clé exigée à chaque appel protège aussi d'une page
 * web hostile : aucun cookie n'ouvre cette adresse.
 */
export async function serveMcp(
  operations: OperationsService,
  caller: Caller,
  req: Request,
  res: Response,
): Promise<void> {
  const handler = createMcpHandler(() => serverFor(operations, caller), {
    maxSubscriptions: 1,
    onerror: (error) => logger.warn(error.message),
  });
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && name !== 'content-length') headers.set(name, String(value));
  }
  try {
    const answer = await handler.fetch(
      new globalThis.Request('http://caisse/mcp', {
        method: req.method,
        headers,
        signal: abort.signal,
        ...(req.method === 'POST' ? { body: JSON.stringify(req.body) } : {}),
      }),
      req.method === 'POST' ? { parsedBody: req.body } : undefined,
    );
    res.status(answer.status);
    answer.headers.forEach((value, name) => res.setHeader(name, value));
    if (!answer.body) return void res.end();
    await pipeline(Readable.fromWeb(answer.body as Parameters<typeof Readable.fromWeb>[0]), res);
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally {
    await handler.close();
  }
}
