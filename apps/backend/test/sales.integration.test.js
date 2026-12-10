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
      email: 'sales-integration@example.invalid',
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
  'sales history filters and refund are persisted, authorized and idempotent',
  { timeout: 30000 },
  async () => {
    const companyId = randomUUID();
    const branchId = randomUUID();
    const userId = randomUUID();
    const productId = randomUUID();
    const saleId = randomUUID();
    const secondSaleId = randomUUID();
    const app = await NestFactory.create(AppModule, { logger: false });
    let serverStarted = false;

    try {
      await prisma.$connect();
      const company = await prisma.company.create({
        data: { id: companyId, name: `Integration ${companyId}` },
      });
      await prisma.branch.create({
        data: { id: branchId, companyId: company.id, name: 'Integration branch' },
      });
      await prisma.user.create({
        data: {
          id: userId,
          companyId,
          email: `sales-${userId}@example.invalid`,
          password: 'not-used-by-this-test',
        },
      });
      const product = await prisma.product.create({
        data: {
          companyId,
          name: 'Integration item',
          price: 5,
          barcode: `test-${productId}`,
          stock: 10,
        },
      });

      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          transform: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.listen(0, '127.0.0.1');
      serverStarted = true;
      const address = app.getHttpServer().address();
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const managerToken = accessToken({ userId, companyId, branchId, role: 'manager' });
      const cashierToken = accessToken({ userId, companyId, branchId, role: 'cashier' });
      const headers = {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
      };
      const createdAt = new Date().toISOString();

      const createdResponse = await fetch(`${baseUrl}/sales`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: saleId,
          customerName: 'Integration customer',
          discount: 0,
          paymentMethod: 'cash',
          amountReceived: 20,
          createdAt,
          items: [{ productId: product.id, quantity: 2 }],
        }),
      });
      assert.equal(createdResponse.status, 201);
      const createdSale = await createdResponse.json();
      assert.equal(createdSale.amount, 10);
      assert.equal(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock,
        8,
      );

      const secondSaleResponse = await fetch(`${baseUrl}/sales`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: secondSaleId,
          customerName: 'Second integration customer',
          discount: 0,
          paymentMethod: 'cash',
          createdAt: new Date(Date.now() + 1).toISOString(),
          items: [{ productId: product.id, quantity: 1 }],
        }),
      });
      assert.equal(secondSaleResponse.status, 201);
      assert.equal((await secondSaleResponse.json()).amount, 5);
      assert.equal(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock,
        7,
      );
      assert.equal(
        (await prisma.payment.findFirstOrThrow({ where: { saleId } })).status,
        'approved',
      );

      const unauthorizedHistory = await fetch(`${baseUrl}/sales`);
      assert.equal(unauthorizedHistory.status, 401);
      const cashierRefund = await fetch(`${baseUrl}/sales/${saleId}/refunds`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Not allowed' }),
      });
      assert.equal(cashierRefund.status, 403);

      const filter = new URLSearchParams({
        from: new Date(Date.now() - 60_000).toISOString(),
        to: new Date(Date.now() + 60_000).toISOString(),
        paymentMethod: 'cash',
        status: 'completed',
        page: '1',
        pageSize: '1',
      });
      const historyResponse = await fetch(`${baseUrl}/sales?${filter}`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      assert.equal(historyResponse.status, 200);
      const history = await historyResponse.json();
      assert.equal(history.total, 2);
      assert.equal(history.totalPages, 2);
      assert.equal(history.summary.completedAmount, 15);
      assert.equal(history.summary.completedCount, 2);
      assert.equal(history.items[0].id, secondSaleId);
      assert.equal(history.items[0].items[0].productName, 'Integration item');
      const secondPageResponse = await fetch(
        `${baseUrl}/sales?${new URLSearchParams({ ...Object.fromEntries(filter), page: '2' })}`,
        {
          headers: { Authorization: `Bearer ${managerToken}` },
        },
      );
      assert.equal((await secondPageResponse.json()).items[0].id, saleId);

      const noCardSales = await fetch(
        `${baseUrl}/sales?${new URLSearchParams({ paymentMethod: 'card', page: '1', pageSize: '10' })}`,
        { headers: { Authorization: `Bearer ${managerToken}` } },
      );
      assert.equal((await noCardSales.json()).total, 0);
      const oversizedPage = await fetch(`${baseUrl}/sales?pageSize=101`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      assert.equal(oversizedPage.status, 400);

      const missingReason = await fetch(`${baseUrl}/sales/${saleId}/refunds`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: '   ' }),
      });
      assert.equal(missingReason.status, 400);
      assert.equal(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock,
        7,
      );

      const refundResponse = await fetch(`${baseUrl}/sales/${saleId}/refunds`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'Customer returned the item' }),
      });
      assert.equal(refundResponse.status, 201);
      const refundedSale = await refundResponse.json();
      assert.equal(refundedSale.status, 'cancelled');
      assert.equal(refundedSale.refund.reason, 'Customer returned the item');
      assert.equal(refundedSale.refund.amount, 10);

      const repeatedRefundResponse = await fetch(`${baseUrl}/sales/${saleId}/refunds`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'Duplicate request' }),
      });
      assert.equal(repeatedRefundResponse.status, 201);
      const repeatedRefund = await repeatedRefundResponse.json();
      assert.equal(repeatedRefund.refund.id, refundedSale.refund.id);
      assert.equal(repeatedRefund.refund.reason, 'Customer returned the item');
      assert.equal(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock,
        9,
      );
      assert.equal(
        await prisma.stockMovement.count({
          where: { saleId, reason: 'return', productId: product.id },
        }),
        1,
      );
      assert.equal(
        (await prisma.payment.findFirstOrThrow({ where: { saleId } })).status,
        'refunded',
      );
      assert.equal(
        await prisma.syncOutbox.count({ where: { entityId: saleId, eventType: 'sale.refunded' } }),
        1,
      );

      const cancelledFilter = new URLSearchParams({
        status: 'cancelled',
        page: '1',
        pageSize: '1',
      });
      const cancelledHistory = await fetch(`${baseUrl}/sales?${cancelledFilter}`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      const cancelledPage = await cancelledHistory.json();
      assert.equal(cancelledPage.total, 1);
      assert.equal(cancelledPage.summary.completedAmount, 0);
      assert.ok(cancelledPage.items[0].refund);
    } finally {
      if (serverStarted) await app.close();
      await purgeFiscal(prisma, [companyId]);
      await prisma.syncOutbox.deleteMany({ where: { entityId: { in: [saleId, secondSaleId] } } });
      await prisma.stockMovement.deleteMany({ where: { saleId: { in: [saleId, secondSaleId] } } });
      await prisma.refund.deleteMany({ where: { saleId } });
      await prisma.payment.deleteMany({ where: { saleId: { in: [saleId, secondSaleId] } } });
      await prisma.sale.deleteMany({ where: { id: { in: [saleId, secondSaleId] } } });
      await prisma.product.deleteMany({ where: { companyId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.cashRegisterSession.deleteMany({ where: { id: branchId } }).catch(() => undefined);
      await prisma.cashRegister.deleteMany({ where: { id: branchId } });
      await prisma.branch.deleteMany({ where: { id: branchId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
      await prisma.$disconnect();
    }
  },
);
