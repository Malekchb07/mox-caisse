import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import express from 'express';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { resolve } from 'node:path';

import { getProductImageDirectory } from './modules/products/product-images.storage';
import { AppModule } from './app.module';
import { getJwtSecret } from './modules/auth/jwt-secret';
import { serveWebFront } from './web-front';

dotenv.config({ path: resolve(process.cwd(), '.env') });
if (!process.env.DATABASE_URL) {
  dotenv.config({ path: resolve(process.cwd(), '..', '..', '.env') });
}

async function bootstrap(): Promise<void> {
  // Échoue immédiatement si la configuration de sécurité est incomplète en production.
  getJwtSecret();
  const app = await NestFactory.create(AppModule);

  app.use(
    helmet({
      // blob: sert à l'aperçu d'une photo de produit avant son envoi.
      contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'data:', 'blob:'] } },
    }),
  );
  if (process.env.WEB_DIST_DIR) serveWebFront(app, process.env.WEB_DIST_DIR);
  app.use('/uploads/products', express.static(getProductImageDirectory(), { index: false }));
  const allowedOrigins = process.env.CORS_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: allowedOrigins && allowedOrigins.length > 0 ? allowedOrigins : true,
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('Caisse POS SaaS API')
    .setDescription('API backend du système POS SaaS multi-tenant pour le marché tunisien.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();
