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
    {
      id: userId,
      email: 'fiscal-integration@example.invalid',
      companyId,
      branchId,
      roles: [role],
      permissions: [],
    },
    jwtSecret,
    { expiresIn: '5m' },
  );
}

test(
  'fiscal journal: numbered tickets, VAT, refunds, copies, Z closure, inalterability and verification',
  { timeout: 60000 },
  async () => {
    const companyId = randomUUID();
    const branchId = randomUUID();
    const ownerId = randomUUID();
    const cashierId = randomUUID();
    const saleId = randomUUID();
    const app = await NestFactory.create(AppModule, { logger: false });
    let serverStarted = false;

    try {
      await prisma.$connect();
      await prisma.company.create({
        data: {
          id: companyId,
          name: `Fiscal ${companyId}`,
          businessType: 'cafe',
          legalName: 'SARL Café Test',
          tradeName: 'Café Test',
          taxId: '1234567/A/M/000',
          address: 'Avenue Habib Bourguiba, Tunis',
        },
      });
      await prisma.branch.create({
        data: {
          id: branchId,
          companyId,
          name: 'Centre',
          fiscalModuleId: 'MDF-TEST-001',
          cashRegisterId: 'CR-0001',
        },
      });
      for (const id of [ownerId, cashierId]) {
        await prisma.user.create({
          data: { id, companyId, email: `fiscal-${id}@example.invalid`, password: 'unused' },
        });
      }
      const coffee = await prisma.product.create({
        data: { companyId, name: 'Café express', price: 2.5, barcode: `c-${companyId}`, taxRate: 19 },
      });
      const water = await prisma.product.create({
        data: { companyId, name: 'Eau minérale', price: 1.07, barcode: `w-${companyId}`, taxRate: 7 },
      });

      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
      await app.listen(0);
      serverStarted = true;
      const baseUrl = await app.getUrl();
      const owner = accessToken({ userId: ownerId, companyId, branchId, role: 'owner' });
      const cashier = accessToken({ userId: cashierId, companyId, branchId, role: 'cashier' });
      const call = (path, token, init = {}) =>
        fetch(`${baseUrl}${path}`, {
          ...init,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...(init.headers ?? {}),
          },
        });

      // Une date dans le futur (horloge de l'appareil faussée) est refusée.
      const future = await call('/sales', cashier, {
        method: 'POST',
        body: JSON.stringify({
          id: randomUUID(),
          paymentMethod: 'cash',
          createdAt: new Date(Date.now() + 3600 * 1000).toISOString(),
          items: [{ productId: coffee.id, quantity: 1 }],
        }),
      });
      assert.equal(future.status, 400);

      // Un prix avec plus de 3 décimales est refusé.
      const badDiscount = await call('/sales', cashier, {
        method: 'POST',
        body: JSON.stringify({
          id: randomUUID(),
          paymentMethod: 'cash',
          discount: 0.0001,
          items: [{ productId: coffee.id, quantity: 1 }],
        }),
      });
      assert.equal(badDiscount.status, 400);

      const salePayload = {
        id: saleId,
        paymentMethod: 'cash',
        discount: 0.5,
        amountReceived: 10,
        createdAt: new Date().toISOString(),
        items: [
          { productId: coffee.id, quantity: 2 },
          { productId: water.id, quantity: 1 },
        ],
      };
      const created = await call('/sales', cashier, { method: 'POST', body: JSON.stringify(salePayload) });
      assert.equal(created.status, 201);
      const sale = await created.json();
      assert.equal(sale.amount, 5.57);
      assert.equal(sale.change, 4.43);
      assert.equal(sale.fiscalTickets.length, 1);
      const saleTicketRef = sale.fiscalTickets[0];
      assert.equal(saleTicketRef.ticketNumber, '00000001');
      assert.equal(saleTicketRef.operationType, 'sale');
      assert.equal(saleTicketRef.transmissionStatus, 'not_configured');
      assert.match(saleTicketRef.qrPayload, /MF=1234567\/A\/M\/000/);
      assert.match(saleTicketRef.qrPayload, /MDF=MDF-TEST-001/);

      // Rejouer la même vente ne crée ni vente ni ticket supplémentaire.
      const replay = await call('/sales', cashier, { method: 'POST', body: JSON.stringify(salePayload) });
      assert.equal(replay.status, 201);
      assert.equal((await replay.json()).fiscalTickets[0].recordId, saleTicketRef.recordId);
      assert.equal(await prisma.fiscalRecord.count({ where: { companyId } }), 1);

      // Ticket complet : mentions obligatoires, TVA ventilée, QR code.
      const ticketResponse = await call(`/fiscal/records/${saleTicketRef.recordId}/ticket`, cashier);
      assert.equal(ticketResponse.status, 200);
      const ticket = await ticketResponse.json();
      assert.equal(ticket.payload.totalTtcMillimes, 5570);
      assert.equal(ticket.payload.discountMillimes, 500);
      assert.equal(
        ticket.payload.totalHtMillimes + ticket.payload.totalTaxMillimes,
        ticket.payload.totalTtcMillimes,
      );
      assert.deepEqual(
        ticket.payload.taxBreakdown.map((entry) => entry.rate),
        [7, 19],
      );
      assert.equal(
        ticket.payload.taxBreakdown.reduce((sum, entry) => sum + entry.ttcMillimes, 0),
        5570,
      );
      assert.equal(ticket.payload.payment.amountPaidMillimes, 10000);
      assert.equal(ticket.payload.payment.changeMillimes, 4430);
      assert.ok(ticket.qrDataUrl.startsWith('data:image/png;base64,'));
      const text = ticket.lines.join('\n');
      for (const mention of ['Ticket N°', 'MF : 1234567/A/M/000', 'MDF-TEST-001', 'TVA 19%', 'TVA 7%', 'TOTAL TTC', 'Montant rendu', 'ORIGINAL']) {
        assert.ok(text.includes(mention), `mention manquante : ${mention}`);
      }

      const escpos = await call(`/fiscal/records/${saleTicketRef.recordId}/escpos`, cashier);
      assert.equal(escpos.status, 200);
      const bytes = Buffer.from(await escpos.arrayBuffer());
      assert.equal(bytes[0], 0x1b);
      assert.equal(bytes[1], 0x40);

      // Le remboursement produit un nouveau ticket numéroté.
      const refundResponse = await call(`/sales/${saleId}/refunds`, owner, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Erreur de commande' }),
      });
      assert.equal(refundResponse.status, 201);
      const refunded = await refundResponse.json();
      assert.equal(refunded.fiscalTickets.length, 2);
      assert.equal(refunded.fiscalTickets[1].operationType, 'refund');
      assert.equal(refunded.fiscalTickets[1].ticketNumber, '00000002');

      // Une réimpression est une copie avec un numéro différent.
      const copyResponse = await call(`/fiscal/records/${saleTicketRef.recordId}/copies`, cashier, { method: 'POST' });
      assert.equal(copyResponse.status, 201);
      const copy = await copyResponse.json();
      assert.equal(copy.ticketType, 'copy');
      assert.equal(copy.ticketNumber, '00000003');
      const copyOfCopy = await call(`/fiscal/records/${copy.recordId}/copies`, cashier, { method: 'POST' });
      assert.equal(copyOfCopy.status, 400);

      // Mode formation : ticket journalisé et numéroté, sans vente, paiement ni stock.
      const salesBefore = await prisma.sale.count({ where: { companyId } });
      const trainingResponse = await call('/fiscal/training-tickets', cashier, {
        method: 'POST',
        body: JSON.stringify({ items: [{ productId: coffee.id, quantity: 3 }], paymentMethod: 'cash', amountReceived: 10 }),
      });
      assert.equal(trainingResponse.status, 201);
      const training = await trainingResponse.json();
      assert.equal(training.operationType, 'training');
      assert.equal(training.ticketNumber, '00000004');
      assert.equal(await prisma.sale.count({ where: { companyId } }), salesBefore);
      const trainingTicket = await (await call(`/fiscal/records/${training.recordId}/ticket`, cashier)).json();
      assert.ok(trainingTicket.lines.join(' ').includes('SANS VALEUR FISCALE'));
      assert.equal(trainingTicket.payload.totalTtcMillimes, 7500);

      // Rapport X : vente et remboursement s'annulent, la copie et la formation sont comptées à part.
      const xReport = await (await call('/fiscal/reports/x', owner)).json();
      assert.equal(xReport.saleCount, 1);
      assert.equal(xReport.refundCount, 1);
      assert.equal(xReport.copyCount, 1);
      assert.equal(xReport.netTtcMillimes, 0);
      assert.equal(xReport.trainingCount, 1);
      assert.equal(xReport.trainingTtcMillimes, 7500);
      assert.equal(xReport.recordCount, 4);

      // Le caissier ne peut pas clôturer ; le propriétaire clôture une seule fois par jour.
      assert.equal((await call('/fiscal/closures', cashier, { method: 'POST' })).status, 403);
      const closureResponse = await call('/fiscal/closures', owner, { method: 'POST' });
      assert.equal(closureResponse.status, 201);
      const closure = await closureResponse.json();
      assert.equal(closure.number, 1);
      assert.equal(closure.recordCount, 4);
      assert.equal(closure.trainingCount, 1);
      assert.equal(closure.salesTtcMillimes, 5570);
      assert.equal(closure.refundsTtcMillimes, 5570);
      assert.equal((await call('/fiscal/closures', owner, { method: 'POST' })).status, 409);
      assert.equal(
        await prisma.fiscalRecord.count({ where: { companyId, closureId: closure.id } }),
        4,
      );

      // Inaltérabilité garantie par la base de données.
      await assert.rejects(
        prisma.fiscalRecord.update({
          where: { id: saleTicketRef.recordId },
          data: { totalTtcMillimes: 1 },
        }),
        /inaltérable/,
      );
      await assert.rejects(
        prisma.fiscalRecord.delete({ where: { id: saleTicketRef.recordId } }),
        /inaltérable/,
      );
      await assert.rejects(
        prisma.sale.update({ where: { id: saleId }, data: { amount: 1 } }),
        /non modifiables/,
      );
      await assert.rejects(prisma.sale.delete({ where: { id: saleId } }), /suppression interdite/);
      await assert.rejects(
        prisma.fiscalClosure.update({ where: { id: closure.id }, data: { netTtcMillimes: 99 } }),
        /inaltérable/,
      );

      const verified = await (await call('/fiscal/verify', owner, { method: 'POST' })).json();
      assert.equal(verified.valid, true);
      assert.equal(verified.checkedRecords, 4);
      assert.equal(verified.checkedClosures, 1);

      const status = await (await call('/fiscal/status', owner)).json();
      assert.equal(status.compliant, false);
      assert.equal(status.checks.find((check) => check.code === 'company_tax_id').ok, true);
      assert.equal(status.checks.find((check) => check.code === 'fiscal_module').ok, true);
      assert.equal(status.checks.find((check) => check.code === 'transmission').ok, false);
      assert.equal(status.lastClosure.number, 1);

      // Identité fiscale : matricule invalide refusé, changement tracé.
      const invalidTaxId = await call('/companies/current', owner, {
        method: 'PATCH',
        body: JSON.stringify({ taxId: 'ABC' }),
      });
      assert.equal(invalidTaxId.status, 400);
      const branchUpdate = await call(`/branches/${branchId}`, owner, {
        method: 'PATCH',
        body: JSON.stringify({ cashRegisterId: 'CR-0002' }),
      });
      assert.equal(branchUpdate.status, 200);
      const audit = await (await call('/fiscal/audit', owner)).json();
      const types = audit.map((event) => event.type);
      for (const type of ['ticket_copy', 'daily_closure', 'chain_verification', 'fiscal_device_changed']) {
        assert.ok(types.includes(type), `trace manquante : ${type}`);
      }

      // Une suppression frauduleuse (contournant l'application) est détectée.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL caisse.fiscal_purge = 'on'");
        await tx.fiscalRecord.deleteMany({ where: { companyId, sequence: 2 } });
      });
      const tampered = await (await call('/fiscal/verify', owner, { method: 'POST' })).json();
      assert.equal(tampered.valid, false);
      assert.ok(tampered.anomalies.some((anomaly) => anomaly.kind === 'sequence_gap'));
      const alarms = await prisma.fiscalAuditEvent.count({
        where: { companyId, type: 'chain_verification', severity: 'alarm' },
      });
      assert.equal(alarms, 1);
    } finally {
      if (serverStarted) await app.close();
      await purgeFiscal(prisma, [companyId]);
      await prisma.syncOutbox.deleteMany({ where: { entityId: saleId } });
      await prisma.stockMovement.deleteMany({ where: { companyId } });
      await prisma.refund.deleteMany({ where: { companyId } });
      await prisma.payment.deleteMany({ where: { companyId } });
      await prisma.sale.deleteMany({ where: { companyId } });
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
