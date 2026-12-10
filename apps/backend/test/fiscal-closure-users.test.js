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
    { id: userId, email: 'closure@example.invalid', companyId, branchId, roles: [role], permissions: [] },
    jwtSecret,
    { expiresIn: '5m' },
  );
}

test(
  'daily closure by user and payment method, cash session drawer with cross-session cash refund',
  { timeout: 60000 },
  async () => {
    const companyId = randomUUID();
    const branchId = randomUUID();
    const ownerId = randomUUID();
    const aminaId = randomUUID();
    const karimId = randomUUID();
    const app = await NestFactory.create(AppModule, { logger: false });
    let started = false;

    try {
      await prisma.company.create({
        data: {
          id: companyId,
          name: `Closure ${companyId}`,
          businessType: 'grocery',
          legalName: 'SARL Clôture',
          tradeName: 'Épicerie Clôture',
          taxId: '1111111/C/M/000',
          address: 'Sfax',
        },
      });
      await prisma.branch.create({ data: { id: branchId, companyId, name: 'Centre' } });
      const people = [
        [ownerId, 'Patron', 'Test'],
        [aminaId, 'Amina', 'Caissière'],
        [karimId, 'Karim', 'Vendeur'],
      ];
      for (const [id, firstName, lastName] of people) {
        await prisma.user.create({
          data: { id, companyId, email: `cl-${id}@example.invalid`, password: 'unused', firstName, lastName },
        });
      }
      const product = await prisma.product.create({
        data: { companyId, name: 'Huile 1L', price: 5, barcode: `cl-${companyId}`, taxRate: 19 },
      });

      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
      await app.listen(0);
      started = true;
      const baseUrl = await app.getUrl();
      const owner = accessToken({ userId: ownerId, companyId, branchId, role: 'owner' });
      const amina = accessToken({ userId: aminaId, companyId, branchId, role: 'cashier' });
      const karim = accessToken({ userId: karimId, companyId, branchId, role: 'seller' });
      const call = async (path, token, body) => {
        const response = await fetch(`${baseUrl}${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const json = await response.json().catch(() => null);
        assert.ok(response.ok, `${path} → ${response.status} ${JSON.stringify(json)}`);
        return json;
      };
      const sell = (token, paymentMethod, quantity) =>
        call('/sales', token, {
          id: randomUUID(),
          paymentMethod,
          ...(paymentMethod === 'cash' ? { amountReceived: 50 } : {}),
          items: [{ productId: product.id, quantity }],
        });

      // Jour 1 : session de caisse, une vente espèces d'Amina, puis fermeture.
      const day1 = await call('/cash-register/sessions', owner, { openingFloat: 20 });
      const oldSale = await sell(amina, 'cash', 2); // 10,000
      await call(`/cash-register/sessions/${day1.id}/close`, owner, { closingCash: 30 });

      // Jour 2 : nouvelle session, ventes des deux employés.
      const day2 = await call('/cash-register/sessions', owner, { openingFloat: 50 });
      await sell(amina, 'cash', 1); // 5,000
      await sell(amina, 'card', 3); // 15,000
      await sell(karim, 'mobile', 4); // 20,000
      await sell(karim, 'cash', 2); // 10,000
      // Le gérant rembourse en espèces la vente du jour 1 : l'argent sort du tiroir du jour 2.
      await call(`/sales/${oldSale.id}/refunds`, owner, { reason: 'Produit défectueux' });
      await call('/fiscal/training-tickets', karim, {
        items: [{ productId: product.id, quantity: 1 }],
        paymentMethod: 'cash',
      });

      const current = await call('/cash-register/current', owner);
      // 50 fond + 5 + 10 espèces − 10 remboursement = 55
      assert.equal(current.expectedCash, 55);
      assert.deepEqual(current.summary.cashRefunds, { count: 1, amount: 10 });
      const byMethod = Object.fromEntries(current.summary.payments.map((row) => [row.method, row.amount]));
      assert.deepEqual(byMethod, { cash: 15, card: 15, mobile: 20 });

      // La session fermée du jour 1 garde son attendu figé (30) malgré le remboursement.
      const history = await call('/cash-register/sessions', owner);
      const closedDay1 = history.find((session) => session.id === day1.id);
      assert.equal(closedDay1.expectedCash, 30);
      assert.equal(closedDay1.difference, 0);

      // Rapport X : ventilation par utilisateur et par mode de paiement.
      const x = await call('/fiscal/reports/x', owner);
      const users = Object.fromEntries(x.userBreakdown.map((entry) => [entry.name, entry]));
      assert.equal(users['Amina Caissière'].saleCount, 3);
      assert.equal(users['Amina Caissière'].salesMillimes, 30000);
      assert.deepEqual(users['Amina Caissière'].payments, { cash: 15000, card: 15000 });
      assert.equal(users['Karim Vendeur'].saleCount, 2);
      assert.equal(users['Karim Vendeur'].trainingCount, 1);
      assert.equal(users['Karim Vendeur'].netMillimes, 30000);
      assert.equal(users['Patron Test'].refundCount, 1);
      assert.equal(users['Patron Test'].netMillimes, -10000);
      assert.deepEqual(users['Patron Test'].payments, { cash: -10000 });
      const sumUsers = x.userBreakdown.reduce((sum, entry) => sum + entry.netMillimes, 0);
      assert.equal(sumUsers, x.netTtcMillimes, 'la somme par utilisateur égale le net du rapport');
      const payments = Object.fromEntries(x.paymentBreakdown.map((row) => [row.method, row.netMillimes]));
      assert.deepEqual(payments, { cash: 15000, card: 15000, mobile: 20000 });

      // Clôture Z : la ventilation est figée et chaînée avec la clôture.
      const closure = await call('/fiscal/closures', owner, {});
      assert.equal(closure.userBreakdown.length, 3);
      const stored = await prisma.fiscalClosure.findUnique({ where: { id: closure.id } });
      assert.equal(stored.userBreakdown.find((entry) => entry.userId === karimId).name, 'Karim Vendeur');
      const verification = await call('/fiscal/verify', owner, {});
      assert.equal(verification.valid, true);

      // Fermeture de la session du jour 2 : écart calculé sur l'attendu correct.
      const closedDay2 = await call(`/cash-register/sessions/${day2.id}/close`, owner, { closingCash: 55 });
      assert.equal(closedDay2.difference, 0);
    } finally {
      if (started) await app.close();
      await purgeFiscal(prisma, [companyId]);
      await prisma.syncOutbox.deleteMany({ where: { companyId } }).catch(() => undefined);
      await prisma.stockMovement.deleteMany({ where: { companyId } });
      await prisma.refund.deleteMany({ where: { companyId } });
      await prisma.payment.deleteMany({ where: { companyId } });
      await prisma.saleItem.deleteMany({ where: { sale: { companyId } } }).catch(() => undefined);
      await prisma.sale.deleteMany({ where: { companyId } });
      await prisma.cashRegisterSession.deleteMany({ where: { companyId } });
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
