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
      email: `${role}@example.invalid`,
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
  'cash register reconciliation and supplier purchase receiving are persisted and scoped',
  { timeout: 30000 },
  async () => {
    const companyId = randomUUID();
    const foreignCompanyId = randomUUID();
    const branchId = randomUUID();
    const foreignBranchId = randomUUID();
    const managerId = randomUUID();
    const cashierId = randomUUID();
    const saleId = randomUUID();
    const createdProductIds = [];
    let sessionId;
    let purchaseId;
    let receiptId;
    const documentDay = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
    let supplierId;
    let app;
    let serverStarted = false;

    try {
      await prisma.$connect();
      await prisma.company.create({ data: { id: companyId, name: `Cash ${companyId}` } });
      await prisma.company.create({
        data: { id: foreignCompanyId, name: `Foreign ${foreignCompanyId}` },
      });
      await prisma.branch.create({ data: { id: branchId, companyId, name: 'Cash branch' } });
      await prisma.branch.create({
        data: { id: foreignBranchId, companyId: foreignCompanyId, name: 'Foreign branch' },
      });
      const managerRole = await prisma.role.create({
        data: { companyId, code: 'manager', name: `Manager ${companyId}` },
      });
      const cashierRole = await prisma.role.create({
        data: { companyId, code: 'cashier', name: `Cashier ${companyId}` },
      });
      await prisma.user.create({
        data: {
          id: managerId,
          companyId,
          defaultBranchId: branchId,
          email: `${managerId}@example.invalid`,
          password: 'unused',
          roles: { create: [{ roleId: managerRole.id }] },
        },
      });
      await prisma.user.create({
        data: {
          id: cashierId,
          companyId,
          defaultBranchId: branchId,
          email: `${cashierId}@example.invalid`,
          password: 'unused',
          roles: { create: [{ roleId: cashierRole.id }] },
        },
      });
      const product = await prisma.product.create({
        data: {
          companyId,
          name: 'Purchase stock item',
          price: 10,
          barcode: `cash-purchase-${companyId}`,
          stock: 3,
        },
      });
      createdProductIds.push(product.id);

      app = await NestFactory.create(AppModule, { logger: false });
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
      );
      await app.listen(0, '127.0.0.1');
      serverStarted = true;
      const baseUrl = `http://127.0.0.1:${app.getHttpServer().address().port}`;
      const managerHeaders = {
        Authorization: `Bearer ${accessToken({ userId: managerId, companyId, branchId, role: 'manager' })}`,
        'Content-Type': 'application/json',
      };
      const cashierHeaders = {
        Authorization: `Bearer ${accessToken({ userId: cashierId, companyId, branchId, role: 'cashier' })}`,
        'Content-Type': 'application/json',
      };
      const foreignHeaders = {
        Authorization: `Bearer ${accessToken({
          userId: randomUUID(),
          companyId: foreignCompanyId,
          branchId: foreignBranchId,
          role: 'owner',
        })}`,
        'Content-Type': 'application/json',
      };

      const opened = await fetch(`${baseUrl}/cash-register/sessions`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({ openingFloat: 50 }),
      });
      assert.equal(opened.status, 201);
      const session = await opened.json();
      sessionId = session.id;
      assert.equal(session.expectedCash, 50);
      assert.equal(
        (
          await fetch(`${baseUrl}/cash-register/sessions`, {
            method: 'POST',
            headers: managerHeaders,
            body: JSON.stringify({ openingFloat: 1 }),
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/cash-register/current`, {
            headers: foreignHeaders,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/cash-register/sessions`, {
            method: 'POST',
            headers: cashierHeaders,
            body: JSON.stringify({ openingFloat: 1 }),
          })
        ).status,
        403,
      );

      const saleResponse = await fetch(`${baseUrl}/sales`, {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({
          id: saleId,
          customerName: 'Cash session sale',
          discount: 0,
          paymentMethod: 'cash',
          amountReceived: 10,
          createdAt: new Date().toISOString(),
          items: [{ productId: product.id, quantity: 1 }],
        }),
      });
      assert.equal(saleResponse.status, 201);
      const payment = await prisma.payment.findFirstOrThrow({ where: { saleId } });
      assert.equal(payment.cashSessionId, sessionId);

      const cashInResponse = await fetch(
        `${baseUrl}/cash-register/sessions/${sessionId}/movements`,
        {
          method: 'POST',
          headers: managerHeaders,
          body: JSON.stringify({ type: 'cash_in', amount: 20, reason: 'Fond ajouté' }),
        },
      );
      assert.equal(cashInResponse.status, 201);
      const cashOutResponse = await fetch(
        `${baseUrl}/cash-register/sessions/${sessionId}/movements`,
        {
          method: 'POST',
          headers: managerHeaders,
          body: JSON.stringify({ type: 'cash_out', amount: 5, reason: 'Dépense urgente' }),
        },
      );
      assert.equal(cashOutResponse.status, 201);
      const current = await fetch(`${baseUrl}/cash-register/current`, {
        headers: managerHeaders,
      }).then((response) => response.json());
      assert.equal(current.expectedCash, 75);

      const supplierResponse = await fetch(`${baseUrl}/suppliers`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({
          name: 'Supplier Test',
          phone: '+21600000000',
          email: 'supplier@example.invalid',
        }),
      });
      assert.equal(supplierResponse.status, 201);
      supplierId = (await supplierResponse.json()).id;
      const suppliers = await fetch(`${baseUrl}/suppliers`, { headers: managerHeaders });
      assert.equal(suppliers.status, 200);
      assert.ok((await suppliers.json()).some((supplier) => supplier.id === supplierId));
      assert.equal(
        (
          await fetch(`${baseUrl}/suppliers`, {
            method: 'POST',
            headers: managerHeaders,
            body: JSON.stringify({ name: 'Supplier Test' }),
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/purchases`, {
            method: 'POST',
            headers: foreignHeaders,
            body: JSON.stringify({
              id: randomUUID(),
              type: 'order',
              documentDay,
              supplierId,
              lines: [{ productId: product.id, quantity: 1, unitCost: 1, vatRate: 19 }],
            }),
          })
        ).status,
        404,
      );

      const createPurchase = await fetch(`${baseUrl}/purchases`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({
          id: randomUUID(),
          type: 'order',
          draft: true,
          documentDay,
          supplierId,
          lines: [{ productId: product.id, quantity: 5, unitCost: 3.25, vatRate: 19 }],
        }),
      });
      assert.equal(createPurchase.status, 201);
      const purchase = await createPurchase.json();
      purchaseId = purchase.id;
      assert.deepEqual([purchase.totalHt, purchase.totalTtc], [16.25, 19.338]);
      assert.equal(purchase.status, 'draft');
      const purchases = await fetch(`${baseUrl}/purchases`, { headers: managerHeaders });
      assert.equal(purchases.status, 200);
      assert.ok((await purchases.json()).some((entry) => entry.id === purchaseId));
      assert.equal(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock,
        2,
      );

      const confirmed = await fetch(`${baseUrl}/purchases/${purchaseId}/confirm`, {
        method: 'POST',
        headers: managerHeaders,
      });
      assert.equal(confirmed.status, 201);
      const receive = (id) =>
        fetch(`${baseUrl}/purchases`, {
          method: 'POST',
          headers: managerHeaders,
          body: JSON.stringify({
            id,
            type: 'receipt',
            documentDay,
            supplierId,
            lines: [
              { sourceItemId: purchase.items[0].id, quantity: 5, unitCost: 3.25, vatRate: 19 },
            ],
          }),
        });
      receiptId = randomUUID();
      const received = await receive(receiptId);
      assert.equal(received.status, 201);
      assert.equal((await received.json()).status, 'validated');
      assert.equal(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock,
        7,
      );
      const movement = await prisma.stockMovement.findFirstOrThrow({
        where: { purchaseId: receiptId },
      });
      assert.equal(movement.quantityDelta, 5);
      assert.equal(movement.reason, 'purchase');
      assert.equal((await receive(randomUUID())).status, 409);
      assert.equal(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock,
        7,
      );

      const closed = await fetch(`${baseUrl}/cash-register/sessions/${sessionId}/close`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({ closingCash: 70 }),
      });
      assert.equal(closed.status, 201);
      const reconciliation = await closed.json();
      assert.equal(reconciliation.expectedCash, 75);
      assert.equal(reconciliation.difference, -5);
      assert.equal(reconciliation.status, 'closed');
      const history = await fetch(`${baseUrl}/cash-register/sessions`, {
        headers: managerHeaders,
      });
      assert.equal(history.status, 200);
      assert.ok((await history.json()).some((entry) => entry.id === sessionId));
      assert.equal(
        (
          await fetch(`${baseUrl}/cash-register/sessions/${sessionId}/movements`, {
            method: 'POST',
            headers: managerHeaders,
            body: JSON.stringify({ type: 'cash_in', amount: 1, reason: 'After close' }),
          })
        ).status,
        404,
      );
    } finally {
      if (serverStarted) await app.close();
      await purgeFiscal(prisma, [companyId, foreignCompanyId]);
      await prisma.stockMovement.deleteMany({ where: { purchase: { companyId } } });
      await prisma.purchase.deleteMany({ where: { companyId } });
      if (sessionId) {
        await prisma.payment.updateMany({
          where: { cashSessionId: sessionId },
          data: { cashSessionId: null },
        });
        await prisma.cashMovement.deleteMany({ where: { sessionId } });
        await prisma.cashRegisterSession.deleteMany({ where: { id: sessionId } });
      }
      await prisma.syncOutbox.deleteMany({ where: { entityId: saleId } });
      await prisma.stockMovement.deleteMany({ where: { saleId } });
      await prisma.payment.deleteMany({ where: { saleId } });
      await prisma.sale.deleteMany({ where: { id: saleId } });
      if (supplierId) await prisma.supplier.deleteMany({ where: { id: supplierId } });
      await prisma.product.deleteMany({ where: { id: { in: createdProductIds } } });
      await prisma.userRole.deleteMany({ where: { userId: { in: [managerId, cashierId] } } });
      await prisma.user.deleteMany({ where: { id: { in: [managerId, cashierId] } } });
      await prisma.role.deleteMany({ where: { companyId: { in: [companyId, foreignCompanyId] } } });
      await prisma.cashRegisterSession
        .deleteMany({ where: { branchId: { in: [branchId, foreignBranchId] } } })
        .catch(() => undefined);
      await prisma.cashRegister.deleteMany({ where: { branchId: { in: [branchId, foreignBranchId] } } });
      await prisma.branch.deleteMany({ where: { id: { in: [branchId, foreignBranchId] } } });
      await prisma.company.deleteMany({ where: { id: { in: [companyId, foreignCompanyId] } } });
      await prisma.$disconnect();
    }
  },
);
