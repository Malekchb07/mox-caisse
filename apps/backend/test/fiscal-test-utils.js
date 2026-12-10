/**
 * Purge des données fiscales créées par un test. Le journal fiscal est
 * inaltérable : la suppression n'est possible qu'avec le drapeau de session
 * caisse.fiscal_purge, réservé aux bases de test.
 */
async function purgeFiscal(prisma, companyIds) {
  const ids = companyIds.filter(Boolean);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL caisse.fiscal_purge = 'on'");
    await tx.fiscalRecord.deleteMany({ where: { companyId: { in: ids } } });
    await tx.fiscalClosure.deleteMany({ where: { companyId: { in: ids } } });
    await tx.fiscalAuditEvent.deleteMany({ where: { companyId: { in: ids } } });
    await tx.fiscalSequence.deleteMany({ where: { companyId: { in: ids } } });
    await tx.fiscalTransmissionState.deleteMany({ where: { companyId: { in: ids } } });
    await tx.fiscalTransmissionOutage.deleteMany({ where: { companyId: { in: ids } } });
  });
}

module.exports = { purgeFiscal };
