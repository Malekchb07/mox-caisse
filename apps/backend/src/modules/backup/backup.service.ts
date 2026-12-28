import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';

import { BackupFile, BackupKind, BackupState } from '@caisse/types';

import { ActivityService } from '../activity/activity.service';
import { tunisBusinessDate } from '../fiscal/fiscal.math';

const NAME = /^caisse-(auto|manuel|avant-mise-a-jour|avant-restauration)-[\d-]{10,20}\.dump$/;
const KINDS: Record<string, BackupKind> = { auto: 'auto', manuel: 'manual' };
/** Sauvegardes gardées de chaque sorte ; celles d'avant une mise à jour ne sont jamais effacées. */
const KEPT = 30;
const CHECK_EVERY_MS = 30 * 60_000;

/**
 * Sauvegarde la base de ce PC une fois par jour. Réservé à l'installation locale : la
 * version en ligne héberge plusieurs entreprises, une copie entière n'y est pas remise.
 */
@Injectable()
export class BackupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BackupService.name);
  private readonly folder = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : null;
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastError: string | null = null;

  constructor(private readonly activity: ActivityService) {}

  onApplicationBootstrap(): void {
    if (!this.folder) return;
    void this.daily();
    this.timer = setInterval(() => void this.daily(), CHECK_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async state(companyId: string): Promise<BackupState> {
    const copy = await this.activity.lastAt(companyId, 'backup.download');
    return {
      enabled: this.folder !== null,
      folder: this.folder,
      files: await this.files(),
      lastError: this.lastError,
      lastCopyAt: copy?.toISOString() ?? null,
    };
  }

  async create(kind: 'auto' | 'manuel' = 'manuel'): Promise<{ name: string }> {
    const folder = this.requireFolder();
    if (this.running) throw new ConflictException('Une sauvegarde est déjà en cours.');
    this.running = true;
    const now = new Date();
    const time = now.toLocaleTimeString('fr-FR', { timeZone: 'Africa/Tunis' }).replace(/\D/g, '');
    const name = `caisse-${kind}-${tunisBusinessDate(now)}-${time}.dump`;
    const partial = join(folder, `${name}.partiel`);
    try {
      await fs.mkdir(folder, { recursive: true });
      await this.dump(partial);
      // Un fichier illisible ne compte pas comme une sauvegarde.
      await this.program('pg_restore', ['--list', partial]);
      await fs.rename(partial, join(folder, name));
      this.lastError = null;
      await this.clean(folder, kind);
      return { name };
    } catch (error) {
      await fs.rm(partial, { force: true }).catch(() => undefined);
      this.lastError = error instanceof Error ? error.message : String(error);
      this.logger.error(`Sauvegarde impossible : ${this.lastError}`);
      throw new InternalServerErrorException(`La sauvegarde a échoué : ${this.lastError}`);
    } finally {
      this.running = false;
    }
  }

  async path(name: string): Promise<string> {
    const folder = this.requireFolder();
    // Le nom vient de l'adresse : seul un fichier de sauvegarde peut être lu.
    if (!NAME.test(name)) throw new BadRequestException('Nom de sauvegarde inconnu.');
    const path = join(folder, name);
    await fs.access(path).catch(() => {
      throw new NotFoundException('Cette sauvegarde n’existe plus.');
    });
    return path;
  }

  private requireFolder(): string {
    if (!this.folder) {
      throw new BadRequestException('Les sauvegardes sur place existent seulement sur un PC installé.');
    }
    return this.folder;
  }

  private async daily(): Promise<void> {
    const day = tunisBusinessDate(new Date());
    const files = await this.files();
    if (files.some((file) => file.name.startsWith(`caisse-auto-${day}`))) return;
    await this.create('auto').catch(() => undefined);
  }

  private async files(): Promise<BackupFile[]> {
    if (!this.folder) return [];
    const folder = this.folder;
    const names = await fs.readdir(folder).catch(() => [] as string[]);
    const files = await Promise.all(
      names.flatMap((name) => {
        const match = NAME.exec(name);
        if (!match) return [];
        return [
          fs.stat(join(folder, name)).then((stat) => ({
            name,
            kind: KINDS[match[1]!] ?? ('update' as const),
            size: stat.size,
            createdAt: stat.mtime.toISOString(),
          })),
        ];
      }),
    );
    return files.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  private async clean(folder: string, kind: 'auto' | 'manuel'): Promise<void> {
    const same = (await this.files()).filter((file) => file.name.startsWith(`caisse-${kind}-`));
    for (const file of same.slice(KEPT)) await fs.rm(join(folder, file.name), { force: true });
  }

  private dump(path: string): Promise<void> {
    const url = new URL(process.env.DATABASE_URL ?? '');
    return this.program(
      'pg_dump',
      [
        '-h', url.hostname,
        '-p', url.port || '5432',
        '-U', decodeURIComponent(url.username),
        '-Fc', '-w',
        '-f', path,
        decodeURIComponent(url.pathname.slice(1)),
      ],
      { PGPASSWORD: decodeURIComponent(url.password) },
    );
  }

  private program(name: string, args: string[], env: Record<string, string> = {}): Promise<void> {
    const file = process.env.PG_BIN_DIR ? join(process.env.PG_BIN_DIR, name) : name;
    return new Promise((done, fail) => {
      const child = spawn(file, args, {
        env: { ...process.env, ...env },
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
      let errors = '';
      child.stderr.on('data', (chunk: Buffer) => {
        errors = (errors + chunk.toString()).slice(-500);
      });
      child.on('error', fail);
      child.on('close', (code) =>
        code === 0 ? done() : fail(new Error(errors.trim() || `${name} a échoué (code ${code}).`)),
      );
    });
  }
}
