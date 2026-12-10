import { HttpException, HttpStatus } from '@nestjs/common';

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

type Entry = { failures: number; firstFailureAt: number; lockedUntil: number };

/**
 * Limite les tentatives de connexion par identifiant pour freiner les
 * attaques par force brute (mémoire locale de l'instance).
 */
export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  assertAllowed(key: string, now = Date.now()): void {
    const entry = this.entries.get(key);
    if (entry && entry.lockedUntil > now) {
      const minutes = Math.ceil((entry.lockedUntil - now) / 60000);
      throw new HttpException(
        `Trop de tentatives de connexion. Réessayez dans ${minutes} minute(s).`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  recordFailure(key: string, now = Date.now()): void {
    const current = this.entries.get(key);
    const entry =
      current && now - current.firstFailureAt < WINDOW_MS
        ? current
        : { failures: 0, firstFailureAt: now, lockedUntil: 0 };
    entry.failures += 1;
    if (entry.failures >= MAX_FAILURES) {
      entry.lockedUntil = now + LOCK_MS;
      entry.failures = 0;
      entry.firstFailureAt = now;
    }
    this.entries.set(key, entry);
    if (this.entries.size > 10000) this.prune(now);
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.lockedUntil < now && now - entry.firstFailureAt > WINDOW_MS) {
        this.entries.delete(key);
      }
    }
  }
}
