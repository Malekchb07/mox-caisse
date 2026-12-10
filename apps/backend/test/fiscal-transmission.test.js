require('dotenv').config({ path: require('node:path').resolve(__dirname, '../../../.env') });
require('reflect-metadata');

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { ValidationPipe } = require('@nestjs/common');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const { createSimulator } = require('../scripts/fiscal-platform-simulator');
const { purgeFiscal } = require('./fiscal-test-utils');

const prisma = new PrismaClient();
const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';
const HOUR = 3600 * 1000;

function accessToken({ userId, companyId, branchId, role }) {
  return jwt.sign(
    { id: userId, email: 'transmission@example.invalid', companyId, branchId, roles: [role], permissions: [] },
    jwtSecret,
    { expiresIn: '5m' },
  );
}

test(
  'fiscal transmission: order, retry with backoff, outages, idempotency, rejection and closures',
  { timeout: 60000 },
  async () => {
    const companyId = randomUUID();
    const branchId = randomUUID();
    const ownerId = randomUUID();
    const cashierId = randomUUID();
    const { server, state } = createSimulator({ token: 'sim-token' });
    await new Promise((resolve) => server.listen(0, resolve));
    process.env.FISCAL_GATEWAY_URL = `http://127.0.0.1:${server.address().port}`;
    process.env.FISCAL_GATEWAY_TOKEN = 'sim-token';
    process.env.FISCAL_TRANSMISSION_INTERVAL_MS = '0';

    const { AppModule } = require('../dist/apps/backend/src/app.module');
    const {
      FiscalTransmissionService,
    } = require('../dist/apps/backend/src/modules/fiscal/fiscal-transmission.service');
    const app = await NestFactory.create(AppModule, { logger: false });
    let started = false;
    const control = (mode) =>
      fetch(`${process.env.FISCAL_GATEWAY_URL}/_control`, { method: 'POST', body: JSON.stringify({ mode }) });

    try {
      await prisma.company.create({
        data: {
          id: companyId,
          name: `Transmission ${companyId}`,
          businessType: 'cafe',
          legalName: 'SARL Transmission',
          tradeName: 'Café Transmission',
          taxId: '7654321/B/M/000',
          address: 'Rue de Marseille, Tunis',
        },
      });
      await prisma.branch.create({
        data: { id: branchId, companyId, name: 'Centre', fiscalModuleId: 'MDF-TR-1', cashRegisterId: 'CR-9' },
      });
      for (const id of [ownerId, cashierId]) {
        await prisma.user.create({ data: { id, companyId, email: `tr-${id}@example.invalid`, password: 'unused' } });
      }
      const coffee = await prisma.product.create({
        data: { companyId, name: 'Café', price: 2.5, barcode: `tr-${companyId}`, taxRate: 19 },
      });

      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
      await app.listen(0);
      started = true;
      const baseUrl = await app.getUrl();
      const transmission = app.get(FiscalTransmissionService);
      const owner = accessToken({ userId: ownerId, companyId, branchId, role: 'owner' });
      const cashier = accessToken({ userId: cashierId, companyId, branchId, role: 'cashier' });
      const call = (path, token, init = {}) =>
        fetch(`${baseUrl}${path}`, {
          ...init,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        });
      const ticket = async () => {
        const response = await call('/fiscal/training-tickets', cashier, {
          method: 'POST',
          body: JSON.stringify({ items: [{ productId: coffee.id, quantity: 1 }], paymentMethod: 'cash' }),
        });
        assert.equal(response.status, 201);
        return response.json();
      };
      const records = () =>
        prisma.fiscalRecord.findMany({ where: { companyId }, orderBy: { sequence: 'asc' } });
      const events = async (type) => prisma.fiscalAuditEvent.count({ where: { companyId, type } });
      const run = (now) => transmission.processPending({ now, branchIds: [branchId] });

      const first = await ticket();
      assert.equal(first.transmissionStatus, 'pending');
      await ticket();

      // 1. Plateforme en panne : on s'arrête au premier échec, attente avant nouvel essai.
      await control('down');
      const t0 = new Date();
      let result = await run(t0);
      assert.deepEqual([result.transmitted, result.failed], [0, 1]);
      let rows = await records();
      assert.equal(rows[0].transmissionStatus, 'failed');
      assert.ok(rows[0].nextTransmissionAt > t0);
      assert.equal(rows[1].transmissionStatus, 'pending', 'le ticket suivant attend son tour');
      assert.equal(await events('transmission_outage_started'), 1);
      const requestsAfterFailure = state.requests;
      await run(t0);
      assert.equal(state.requests, requestsAfterFailure, 'pas de nouvel essai pendant l’attente');

      // 2. Panne longue : alerte à 24 h puis alarme à 72 h (art. 13), une seule fois chacune.
      await run(new Date(t0.getTime() + 25 * HOUR));
      await run(new Date(t0.getTime() + 26 * HOUR));
      assert.equal(await events('transmission_outage_24h'), 1);
      await run(new Date(t0.getTime() + 73 * HOUR));
      assert.equal(await events('transmission_outage_72h'), 1);
      let overview = await (await call('/fiscal/transmissions', owner)).json();
      assert.ok(overview.outageStartedAt);
      assert.ok(overview.outageDaysThisYear >= 1);
      assert.equal(overview.records.failed, 1);

      // 3. Retour de la plateforme : tout part dans l'ordre, la panne est close.
      await control('up');
      result = await run(new Date(t0.getTime() + 80 * HOUR));
      assert.equal(result.transmitted, 2);
      rows = await records();
      assert.ok(rows.every((row) => row.transmissionStatus === 'transmitted' && row.transmissionRef.startsWith('SIM-')));
      assert.equal(await events('transmission_restored'), 1);
      const outages = await prisma.fiscalTransmissionOutage.findMany({ where: { branchId } });
      assert.equal(outages.length, 1);
      assert.ok(outages[0].endedAt);

      // 4. Réponse perdue puis renvoi : la plateforme ne compte pas le ticket deux fois.
      const receivedBefore = state.received.length;
      await prisma.fiscalRecord.update({
        where: { id: rows[1].id },
        data: { transmissionStatus: 'pending', transmissionRef: null },
      });
      await run(new Date());
      assert.equal(state.received.length, receivedBefore);
      assert.equal((await records())[1].transmissionStatus, 'transmitted');

      // 5. Clôture Z : transmise après ses tickets, puis via l'API de l'établissement.
      assert.equal((await call('/fiscal/closures', owner, { method: 'POST' })).status, 201);
      await ticket(); // ticket du jour suivant, non clôturé
      const processed = await call('/fiscal/transmissions/process', owner, { method: 'POST' });
      assert.equal(processed.status, 201);
      assert.equal((await processed.json()).transmitted, 2);
      const closure = await prisma.fiscalClosure.findFirst({ where: { companyId } });
      assert.equal(closure.transmissionStatus, 'transmitted');
      assert.equal(state.branches.get(branchId).lastClosure, 1);
      assert.equal(state.branches.get(branchId).lastSequence, 3);
      assert.equal((await call('/fiscal/transmissions/process', cashier, { method: 'POST' })).status, 403);

      // 6. Refus définitif : alarme, et la file de l'établissement est bloquée (pas de trou).
      await control('reject');
      await ticket();
      await ticket();
      result = await run(new Date());
      assert.equal(result.rejected, 1);
      rows = await records();
      assert.equal(rows[3].transmissionStatus, 'rejected');
      assert.equal(rows[4].transmissionStatus, 'pending');
      assert.equal(await events('transmission_rejected'), 1);
      await control('up');
      await run(new Date());
      assert.equal((await records())[4].transmissionStatus, 'pending', 'bloqué derrière le refus');
      const status = await (await call('/fiscal/status', owner)).json();
      assert.equal(status.checks.find((check) => check.code === 'transmission_outages').ok, false);

      // Après correction, le gérant remet en file : tout repart dans l'ordre.
      assert.equal((await call('/fiscal/transmissions/requeue', cashier, { method: 'POST' })).status, 403);
      const requeued = await (await call('/fiscal/transmissions/requeue', owner, { method: 'POST' })).json();
      assert.equal(requeued.records, 1);
      result = await run(new Date());
      assert.equal(result.transmitted, 2);
      assert.equal(state.branches.get(branchId).lastSequence, 5);
      overview = await (await call('/fiscal/transmissions', owner)).json();
      assert.equal(overview.records.transmitted, 5);
      assert.equal(overview.outageStartedAt, null);
      assert.equal(overview.rejected.length, 0);

      // 7. La plateforme refuse un ticket dont l'empreinte a été falsifiée.
      const forged = transmission.recordEnvelope(rows[0], {
        companyId,
        taxId: '7654321/B/M/000',
        branchId: randomUUID(),
        fiscalModuleId: null,
        cashRegisterId: null,
      });
      forged.payload = { ...forged.payload, totalTtcMillimes: 1 };
      const forgedResponse = await fetch(`${process.env.FISCAL_GATEWAY_URL}/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sim-token' },
        body: JSON.stringify(forged),
      });
      assert.equal(forgedResponse.status, 422);
    } finally {
      if (started) await app.close();
      server.close();
      await purgeFiscal(prisma, [companyId]);
      await prisma.product.deleteMany({ where: { companyId } });
      await prisma.user.deleteMany({ where: { companyId } });
      await prisma.cashRegisterSession.deleteMany({ where: { companyId } }).catch(() => undefined);
      await prisma.cashRegister.deleteMany({ where: { companyId } });
      await prisma.branch.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
      await prisma.$disconnect();
    }
  },
);
