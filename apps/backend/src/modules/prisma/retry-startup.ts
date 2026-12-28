import { Prisma } from '@prisma/client';

/** Clé étrangère disparue, interblocage, conflit de sérialisation. */
const RACE_CODES = ['23503', '40P01', '40001'];

function isRace(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return error.code === 'P2034' || RACE_CODES.includes(String(error.meta?.code ?? ''));
}

/**
 * Rejoue une reprise de démarrage gênée par une écriture simultanée, par exemple un
 * établissement supprimé pendant que sa caisse principale se crée. L'étape doit
 * être sans effet quand tout est déjà fait.
 */
export async function retryStartup(step: () => Promise<void>, attempts = 5): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await step();
    } catch (error) {
      if (attempt >= attempts || !isRace(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}
