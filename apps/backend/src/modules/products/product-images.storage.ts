import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function getProductImageDirectory(): string {
  const directory = process.env.PRODUCT_IMAGES_DIR ?? join(process.cwd(), 'uploads', 'products');
  mkdirSync(directory, { recursive: true });
  return directory;
}
