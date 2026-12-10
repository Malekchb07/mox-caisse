require('dotenv').config({ path: require('node:path').resolve(__dirname, '../../../.env') });
require('reflect-metadata');

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { ValidationPipe } = require('@nestjs/common');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/apps/backend/src/app.module');
const { purgeFiscal } = require('./fiscal-test-utils');

const prisma = new PrismaClient();
const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';

function accessToken({ userId, companyId, branchId, role }) {
  return jwt.sign(
    { id: userId, email: 'multi@example.invalid', companyId, branchId, roles: [role], permissions: [] },
    jwtSecret,
    { expiresIn: '5m' },
  );
}

test(
  'several registers in one branch: own numbering, chain, drawer, Z closure and transmission scope',
  { timeout: 60000 },
  async () => {
    const companyId = randomUUID();
    const branchId = randomUUID();
    const otherBranchId = randomUUID();
    const ownerId = randomUUID();
    const cashierId = randomUUID();
    const app = await NestFactory.create(AppModule, { logger: false });
    let started = false;

    try {
      await prisma.company.create({
        data: {
          id: companyId,
          name: `Multi ${companyId}`,
          businessType: 'grocery',
          legalName: 'SARL Multi Caisse',
          tradeName: 'Supérette Multi',
          taxId: '2222222/D/M/000',
          address: 'Sousse',
        },
      });
      await prisma.branch.create({
        data: { id: branchId, companyId, name: 'Centre', cashRegisterId: 'SN-A-001', fiscalModuleId: 'MDF-A' },
      });
      await prisma.branch.create({ data: { id: otherBranchId, companyId, name: 'Annexe' } });
      for (const id of [ownerId, cashierId]) {
        await prisma.user.create({
          data: { id, companyId, email: `mr-${id}@example.invalid`, password: 'unused', firstName: 'U', lastName: id.slice(0, 4) },
        });
      }
      const product = await prisma.product.create({
        data: { companyId, name: 'Lait 1L', price: 1.5, barcode: `mr-${companyId}`, taxRate: 7 },
      });

      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
      await app.listen(0);
      started = true;
      const baseUrl = await app.getUrl();
      const owner = accessToken({ userId: ownerId, companyId, branchId, role: 'owner' });
      const cashier = accessToken({ userId: cashierId, companyId, branchId, role: 'cashier' });
      const raw = (path, token, { body, register, method } = {}) =>
        fetch(`${baseUrl}${path}`, {
          method: method ?? (body === undefined ? 'GET' : 'POST'),
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...(register ? { 'X-Cash-Register-Id': register } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      const call = async (path, token, options) => {
        const response = await raw(path, token, options);
        const json = await response.json().catch(() => null);
        assert.ok(response.ok, `${path} → ${response.status} ${JSON.stringify(json)}`);
        return json;
      };
      const sell = (register, quantity, paymentMethod = 'cash', token = cashier) =>
        call('/sales', token, {
          register,
          body: {
            id: randomUUID(),
            paymentMethod,
            ...(paymentMethod === 'cash' ? { amountReceived: 20 } : {}),
            items: [{ productId: product.id, quantity }],
          },
        });

      // Une seule caisse : aucun choix à faire (compatibilité avec l'existant).
      const single = await sell(undefined, 1);
      assert.equal(single.fiscalTickets[0].ticketNumber, '00000001');
      const registers = await call('/fiscal/registers', cashier);
      assert.equal(registers.length, 1);
      const r1 = registers[0];
      assert.equal(r1.id, branchId, 'la caisse principale reprend l’identifiant de l’établissement');
      assert.equal(r1.code, 'SN-A-001');

      // Seul le propriétaire ajoute une caisse ; numéro unique par établissement.
      assert.equal((await raw('/fiscal/registers', cashier, { body: { code: 'X', name: 'X' } })).status, 403);
      const r2 = await call('/fiscal/registers', owner, {
        body: { code: 'SN-B-002', name: 'Caisse 2', fiscalModuleId: 'MDF-B' },
      });
      assert.equal((await raw('/fiscal/registers', owner, { body: { code: 'SN-B-002', name: 'Doublon' } })).status, 409);

      // Avec deux caisses, le poste doit dire laquelle il est.
      const ambiguous = await raw('/sales', cashier, {
        body: { id: randomUUID(), paymentMethod: 'card', items: [{ productId: product.id, quantity: 1 }] },
      });
      assert.equal(ambiguous.status, 400);
      assert.equal((await ambiguous.json()).code, 'REGISTER_REQUIRED');
      // Caisse d'un autre établissement ou inconnue : refusée.
      const foreign = await raw('/sales', cashier, {
        register: otherBranchId,
        body: { id: randomUUID(), paymentMethod: 'card', items: [{ productId: product.id, quantity: 1 }] },
      });
      assert.equal(foreign.status, 400);

      // Tiroirs : un par caisse.
      const drawer1 = await call('/cash-register/sessions', owner, { register: r1.id, body: { openingFloat: 10 } });
      const drawer2 = await call('/cash-register/sessions', owner, { register: r2.id, body: { openingFloat: 30 } });
      assert.equal(drawer2.register.id, r2.id);
      assert.equal(
        (await raw('/cash-register/sessions', owner, { register: r1.id, body: { openingFloat: 5 } })).status,
        409,
      );

      // Chaque caisse a sa numérotation : la caisse 2 commence à 00000001.
      const a = await sell(r1.id, 2); // 3,000 en espèces, caisse 1
      const b = await sell(r2.id, 4); // 6,000 en espèces, caisse 2
      await sell(r2.id, 2, 'card'); // 3,000 carte, caisse 2
      assert.equal(a.fiscalTickets[0].ticketNumber, '00000002');
      assert.equal(b.fiscalTickets[0].ticketNumber, '00000001');
      const bTicket = await call(`/fiscal/records/${b.fiscalTickets[0].recordId}/ticket`, cashier);
      assert.ok(bTicket.lines.some((line) => line.includes('Caisse 2') && line.includes('SN-B-002')));
      assert.equal(bTicket.payload.fiscalModuleId, 'MDF-B');
      assert.match(bTicket.qrPayload, /CR=SN-B-002/);

      // Vente hors ligne synchronisée depuis un autre poste : la caisse de la vente prime.
      const offline = await call('/sales', cashier, {
        register: r1.id,
        body: {
          id: randomUUID(),
          registerId: r2.id,
          paymentMethod: 'card',
          items: [{ productId: product.id, quantity: 1 }],
        },
      });
      assert.equal(offline.fiscalTickets[0].ticketNumber, '00000003');

      // Remboursement fait depuis la caisse 2 d'une vente de la caisse 1 :
      // ticket sur la caisse 2, argent sorti du tiroir 2.
      const refunded = await call(`/sales/${a.id}/refunds`, owner, { register: r2.id, body: { reason: 'Erreur' } });
      const refundTicket = refunded.fiscalTickets.find((ticket) => ticket.operationType === 'refund');
      assert.equal(refundTicket.ticketNumber, '00000004');
      const current1 = await call('/cash-register/current', owner, { register: r1.id });
      const current2 = await call('/cash-register/current', owner, { register: r2.id });
      assert.equal(current1.expectedCash, 13); // 10 + 3
      assert.equal(current2.expectedCash, 33); // 30 + 6 − 3
      assert.equal(current1.id, drawer1.id);

      // Copie : journalisée sur la caisse de l'original, quel que soit le poste.
      const copy = await call(`/fiscal/records/${a.fiscalTickets[0].recordId}/copies`, cashier, { register: r2.id, body: {} });
      assert.equal(copy.ticketNumber, '00000003');

      // Rapport X de l'établissement : détail par caisse ; X d'une caisse seule.
      const xAll = await call('/fiscal/reports/x', owner);
      assert.equal(xAll.registerBreakdown.length, 2);
      assert.equal(xAll.lastSequence, null);
      const byRegister = Object.fromEntries(xAll.registerBreakdown.map((entry) => [entry.code, entry]));
      assert.equal(byRegister['SN-A-001'].recordCount, 3);
      assert.equal(byRegister['SN-B-002'].recordCount, 4);
      assert.equal(xAll.netTtcMillimes, byRegister['SN-A-001'].netTtcMillimes + byRegister['SN-B-002'].netTtcMillimes);
      const x2 = await call(`/fiscal/reports/x?registerId=${r2.id}`, owner);
      assert.equal(x2.recordCount, 4);
      assert.equal(x2.lastSequence, 4);

      // Clôture Z : une par caisse, chacune sa numérotation et sa chaîne.
      assert.equal((await raw('/fiscal/closures', owner, { body: {} })).status, 400, 'caisse à préciser');
      const z1 = await call('/fiscal/closures', owner, { register: r1.id, body: {} });
      assert.equal(z1.number, 1);
      assert.equal(z1.registerId, r1.id);
      assert.equal(z1.recordCount, 3);
      assert.equal((await raw('/fiscal/closures', owner, { register: r1.id, body: {} })).status, 409);
      const xAfter = await call('/fiscal/reports/x', owner);
      assert.equal(xAfter.recordCount, 4, 'la caisse 2 reste ouverte');
      const z2 = await call('/fiscal/closures', owner, { register: r2.id, body: {} });
      assert.equal(z2.number, 1);
      assert.equal((await call(`/fiscal/closures?registerId=${r2.id}`, owner)).length, 1);
      assert.equal((await call('/fiscal/closures', owner)).length, 2);

      // Intégrité : chaque caisse est vérifiée séparément.
      const verification = await call('/fiscal/verify', owner, { body: {} });
      assert.equal(verification.valid, true);
      assert.equal(verification.registers.length, 2);
      assert.equal(verification.checkedRecords, 7);

      // Conformité : module fiscal et numéro par caisse.
      const status = await call('/fiscal/status', owner);
      assert.equal(status.registers.length, 2);
      assert.equal(status.checks.find((check) => check.code === 'fiscal_module').ok, true);

      // Désactivation : refusée tant que le tiroir est ouvert.
      assert.equal(
        (await raw(`/fiscal/registers/${r2.id}`, owner, { method: 'PATCH', body: { isActive: false } })).status,
        409,
      );
      await call(`/cash-register/sessions/${drawer2.id}/close`, owner, { body: { closingCash: 33 } });
      await call(`/fiscal/registers/${r2.id}`, owner, { method: 'PATCH', body: { isActive: false } });
      const disabled = await raw('/sales', cashier, {
        register: r2.id,
        body: { id: randomUUID(), paymentMethod: 'card', items: [{ productId: product.id, quantity: 1 }] },
      });
      assert.equal(disabled.status, 400);
      // Une seule caisse active : plus besoin de la préciser.
      const back = await sell(undefined, 1, 'card');
      assert.equal(back.fiscalTickets[0].ticketNumber, '00000004');
      const audit = await prisma.fiscalAuditEvent.count({
        where: { companyId, type: { in: ['cash_register_created', 'cash_register_changed'] } },
      });
      assert.equal(audit, 2);
    } finally {
      if (started) await app.close();
      await purgeFiscal(prisma, [companyId]);
      await prisma.stockMovement.deleteMany({ where: { companyId } });
      await prisma.refund.deleteMany({ where: { companyId } });
      await prisma.payment.deleteMany({ where: { companyId } });
      await prisma.saleItem.deleteMany({ where: { sale: { companyId } } }).catch(() => undefined);
      await prisma.sale.deleteMany({ where: { companyId } });
      await prisma.cashRegisterSession.deleteMany({ where: { companyId } });
      await prisma.cashRegister.deleteMany({ where: { companyId } });
      await prisma.product.deleteMany({ where: { companyId } });
      await prisma.user.deleteMany({ where: { companyId } });
      await prisma.branch.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
      await prisma.$disconnect();
    }
  },
);
