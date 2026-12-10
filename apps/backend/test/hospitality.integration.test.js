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
  'hospitality orders and kitchen tickets persist by branch and close atomically as sales',
  { timeout: 30000 },
  async () => {
    const companyId = randomUUID();
    const foreignCompanyId = randomUUID();
    const branchId = randomUUID();
    const foreignBranchId = randomUUID();
    const waiterId = randomUUID();
    const kitchenId = randomUUID();
    const managerId = randomUUID();
    let productId;
    const saleIds = [];
    const paymentIds = [];
    let app;
    let serverStarted = false;

    try {
      await prisma.$connect();
      await prisma.company.create({
        data: { id: companyId, name: `Hospitality ${companyId}`, businessType: 'cafe' },
      });
      await prisma.company.create({
        data: { id: foreignCompanyId, name: `Foreign ${foreignCompanyId}`, businessType: 'cafe' },
      });
      await prisma.branch.create({
        data: { id: branchId, companyId, name: 'Cafe branch', businessType: 'cafe' },
      });
      await prisma.branch.create({
        data: { id: foreignBranchId, companyId: foreignCompanyId, name: 'Foreign branch' },
      });
      const waiterRole = await prisma.role.create({
        data: { companyId, code: 'waiter', name: `Waiter ${companyId}` },
      });
      const kitchenRole = await prisma.role.create({
        data: { companyId, code: 'kitchen', name: `Kitchen ${companyId}` },
      });
      const managerRole = await prisma.role.create({
        data: { companyId, code: 'manager', name: `Manager ${companyId}` },
      });
      await prisma.user.create({
        data: {
          id: waiterId,
          companyId,
          defaultBranchId: branchId,
          email: `${waiterId}@example.invalid`,
          password: 'unused',
          roles: { create: [{ roleId: waiterRole.id }] },
        },
      });
      await prisma.user.create({
        data: {
          id: kitchenId,
          companyId,
          defaultBranchId: branchId,
          email: `${kitchenId}@example.invalid`,
          password: 'unused',
          roles: { create: [{ roleId: kitchenRole.id }] },
        },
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
      const product = await prisma.product.create({
        data: {
          companyId,
          name: 'Integration sandwich',
          price: 8.5,
          barcode: `hospitality-${companyId}`,
          stock: 7,
        },
      });
      productId = product.id;

      app = await NestFactory.create(AppModule, { logger: false });
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
      );
      await app.listen(0, '127.0.0.1');
      serverStarted = true;
      const baseUrl = `http://127.0.0.1:${app.getHttpServer().address().port}`;
      const waiterHeaders = {
        Authorization: `Bearer ${accessToken({ userId: waiterId, companyId, branchId, role: 'waiter' })}`,
        'Content-Type': 'application/json',
      };
      const kitchenHeaders = {
        Authorization: `Bearer ${accessToken({ userId: kitchenId, companyId, branchId, role: 'kitchen' })}`,
        'Content-Type': 'application/json',
      };
      const managerHeaders = {
        Authorization: `Bearer ${accessToken({ userId: managerId, companyId, branchId, role: 'manager' })}`,
        'Content-Type': 'application/json',
      };
      const foreignHeaders = {
        Authorization: `Bearer ${accessToken({
          userId: randomUUID(),
          companyId: foreignCompanyId,
          branchId: foreignBranchId,
          role: 'owner',
        })}`,
      };

      const tablesResponse = await fetch(`${baseUrl}/hospitality/tables`, {
        headers: waiterHeaders,
      });
      assert.equal(tablesResponse.status, 200);
      const tables = await tablesResponse.json();
      assert.equal(tables.length, 8);
      assert.equal(tables[0].activeOrder, null);
      const createdTableResponse = await fetch(`${baseUrl}/hospitality/tables`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({ label: 'VIP', seats: 6 }),
      });
      assert.equal(createdTableResponse.status, 201);
      assert.equal((await createdTableResponse.json()).label, 'VIP');
      assert.equal(
        (
          await fetch(`${baseUrl}/hospitality/tables`, {
            method: 'POST',
            headers: waiterHeaders,
            body: JSON.stringify({ label: 'Restricted', seats: 2 }),
          })
        ).status,
        403,
      );
      const table = tables[0];

      const openResponse = await fetch(`${baseUrl}/hospitality/tables/${table.id}/orders`, {
        method: 'POST',
        headers: waiterHeaders,
      });
      assert.equal(openResponse.status, 201);
      const order = await openResponse.json();
      const reopenResponse = await fetch(`${baseUrl}/hospitality/tables/${table.id}/orders`, {
        method: 'POST',
        headers: waiterHeaders,
      });
      assert.equal((await reopenResponse.json()).id, order.id);
      assert.equal(
        (
          await fetch(`${baseUrl}/hospitality/tables/${table.id}/orders`, {
            method: 'POST',
            headers: foreignHeaders,
          })
        ).status,
        404,
      );

      const updateItems = await fetch(`${baseUrl}/hospitality/orders/${order.id}/items`, {
        method: 'PUT',
        headers: waiterHeaders,
        body: JSON.stringify({ items: [{ productId, quantity: 2 }] }),
      });
      assert.equal(updateItems.status, 200);
      assert.equal((await updateItems.json()).items[0].unitPrice, 8.5);

      const sendResponse = await fetch(
        `${baseUrl}/hospitality/orders/${order.id}/kitchen-tickets`,
        { method: 'POST', headers: waiterHeaders },
      );
      assert.equal(sendResponse.status, 201);
      const ticket = await sendResponse.json();
      assert.equal(ticket.status, 'sent');
      assert.equal(ticket.items[0].quantity, 2);
      assert.equal(
        (
          await fetch(`${baseUrl}/hospitality/orders/${order.id}/items`, {
            method: 'PUT',
            headers: waiterHeaders,
            body: JSON.stringify({ items: [{ productId, quantity: 1 }] }),
          })
        ).status,
        409,
      );

      const kitchenTickets = await fetch(`${baseUrl}/hospitality/kitchen-tickets`, {
        headers: kitchenHeaders,
      }).then((response) => response.json());
      assert.equal(kitchenTickets.length, 1);
      assert.equal(kitchenTickets[0].tableLabel, table.label);
      assert.equal(
        (
          await fetch(`${baseUrl}/hospitality/kitchen-tickets`, {
            headers: foreignHeaders,
          })
        ).status,
        200,
      );

      for (const status of ['preparing', 'ready']) {
        const transition = await fetch(`${baseUrl}/hospitality/kitchen-tickets/${ticket.id}`, {
          method: 'PATCH',
          headers: kitchenHeaders,
          body: JSON.stringify({ status }),
        });
        assert.equal(transition.status, 200);
      }
      assert.equal(
        (
          await fetch(`${baseUrl}/hospitality/kitchen-tickets/${ticket.id}`, {
            method: 'PATCH',
            headers: kitchenHeaders,
            body: JSON.stringify({ status: 'ready' }),
          })
        ).status,
        409,
      );

      const closeResponse = await fetch(`${baseUrl}/hospitality/orders/${order.id}/close`, {
        method: 'POST',
        headers: waiterHeaders,
        body: JSON.stringify({ paymentMethod: 'cash' }),
      });
      assert.equal(closeResponse.status, 201);
      const sale = await closeResponse.json();
      saleIds.push(sale.id);
      assert.equal(sale.amount, 17);
      assert.equal(sale.items[0].quantity, 2);
      const persistedOrder = await prisma.hospitalityOrder.findUniqueOrThrow({
        where: { id: order.id },
      });
      assert.equal(persistedOrder.status, 'closed');
      assert.equal(persistedOrder.saleId, sale.id);
      assert.ok(persistedOrder.closedAt);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock, 5);
      const payment = await prisma.payment.findFirstOrThrow({ where: { saleId: sale.id } });
      paymentIds.push(payment.id);
      assert.equal(payment.status, 'approved');
      assert.equal(
        await prisma.kitchenTicketStatusHistory.count({ where: { ticketId: ticket.id } }),
        3,
      );

      const retryResponse = await fetch(`${baseUrl}/hospitality/orders/${order.id}/close`, {
        method: 'POST',
        headers: waiterHeaders,
        body: JSON.stringify({ paymentMethod: 'cash' }),
      });
      assert.equal(retryResponse.status, 201);
      assert.equal((await retryResponse.json()).id, sale.id);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock, 5);

      const refreshedTables = await fetch(`${baseUrl}/hospitality/tables`, {
        headers: waiterHeaders,
      }).then((response) => response.json());
      assert.equal(
        refreshedTables.find((candidate) => candidate.id === table.id).activeOrder,
        null,
      );

      const emptyOrder = await fetch(`${baseUrl}/hospitality/tables/${table.id}/orders`, {
        method: 'POST',
        headers: waiterHeaders,
      }).then((response) => response.json());
      assert.equal(
        (
          await fetch(`${baseUrl}/hospitality/orders/${emptyOrder.id}`, {
            method: 'DELETE',
            headers: waiterHeaders,
          })
        ).status,
        200,
      );
    } finally {
      if (serverStarted) await app.close();
      await purgeFiscal(prisma, [companyId, foreignCompanyId]);
      await prisma.syncOutbox.deleteMany({
        where: { entityId: { in: [...saleIds, ...paymentIds] } },
      });
      await prisma.stockMovement.deleteMany({ where: { saleId: { in: saleIds } } });
      await prisma.payment.deleteMany({ where: { saleId: { in: saleIds } } });
      await prisma.hospitalityOrder.deleteMany({ where: { companyId } });
      await prisma.sale.deleteMany({ where: { id: { in: saleIds } } });
      if (productId) await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.userRole.deleteMany({
        where: { userId: { in: [waiterId, kitchenId, managerId] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: [waiterId, kitchenId, managerId] } } });
      await prisma.role.deleteMany({ where: { companyId: { in: [companyId, foreignCompanyId] } } });
      await prisma.diningTable.deleteMany({ where: { companyId } });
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
