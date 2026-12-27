import type { Prisma } from '@prisma/client';

/** Nom recopié sur les documents : il reste lisible si le compte est supprimé. */
export async function userDisplayName(tx: Prisma.TransactionClient, userId: string): Promise<string> {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, email: true },
  });
  return [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Inconnu';
}
