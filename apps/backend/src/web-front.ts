import type { INestApplication } from '@nestjs/common';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Publie le back-office et l'API sur une seule adresse (hébergement en ligne) :
 * `/api/...` atteint l'API, toute autre lecture renvoie l'application web.
 * Sans WEB_DIST_DIR (développement, installateur Windows), rien ne change.
 */
export function serveWebFront(app: INestApplication, webDistDir: string): void {
  const root = resolve(webDistDir);
  const index = join(root, 'index.html');
  if (!existsSync(index)) throw new Error(`WEB_DIST_DIR ne contient pas index.html : ${root}`);

  const assets = express.static(root, {
    index: false,
    setHeaders: (res, file) => {
      if (file.startsWith(join(root, 'assets'))) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (/^\/api\/docs(?:[/?-]|$)/.test(req.url)) return next();
    if (req.url.startsWith('/api/')) {
      req.url = req.url.slice('/api'.length);
      return next();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    return assets(req, res, (error?: unknown) => {
      if (error) return next(error);
      if (req.path.startsWith('/assets/')) return res.status(404).end();
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(index);
    });
  });
}
