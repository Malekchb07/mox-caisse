'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
require('dotenv').config({ path: require('node:path').resolve(__dirname, '../../../.env') });
require('reflect-metadata');
const { PrismaClient } = require('@prisma/client');

const dist = '../dist/apps/backend/src/modules';
const { CashRegistersService } = require(`${dist}/fiscal/cash-registers.service`);
const { StockService } = require(`${dist}/stock/stock.service`);

// Le démarrage lit l'établissement, puis attend la suppression déjà commencée.
test('un établissement supprimé pendant le démarrage ne bloque pas le serveur', { timeout: 60000 }, async () => {
  const prisma = new PrismaClient();
  const companyId = randomUUID();
  try {
    await prisma.company.create({ data: { id: companyId, name: `Démarrage ${companyId}` } });
    for (const Service of [CashRegistersService, StockService]) {
      const branchId = randomUUID();
      await prisma.branch.create({ data: { id: branchId, companyId, name: 'Éphémère' } });
      let starting;
      await prisma.$transaction(async (tx) => {
        await tx.branch.delete({ where: { id: branchId } });
        starting = new Service(prisma).onModuleInit();
        starting.catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      });
      await starting;
      assert.equal(await prisma.cashRegister.count({ where: { branchId } }), 0);
      assert.equal(await prisma.warehouse.count({ where: { branchId } }), 0);
    }
  } finally {
    await prisma.company.deleteMany({ where: { id: companyId } });
    await prisma.$disconnect();
  }
});
