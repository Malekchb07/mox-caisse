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
const { computeFiscalTotals } = require('../dist/apps/backend/src/modules/fiscal/fiscal.math');
const { splitHt } = require('../dist/apps/backend/src/modules/reports/report-lines');
const { undoMovement } = require('../dist/apps/backend/src/modules/reports/stock-report.service');
const {
  comparedDay,
  comparedPeriod,
} = require('../dist/apps/backend/src/modules/reports/report-period');
const { purgeFiscal } = require('./fiscal-test-utils');

const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';
const tunis = (offset = 0) =>
  new Date(Date.now() + 3600000 + offset * 86400000).toISOString().slice(0, 10);

function generator(seed) {
  return (max) => (seed = (seed * 48271) % 2147483647) % max;
}

test('the net amount of the lines adds up to the ticket, for every rate', () => {
  const random = generator(11);
  for (let round = 0; round < 5000; round++) {
    const items = Array.from({ length: 1 + random(8) }, (_, index) => ({
      productId: index,
      name: `A${index}`,
      quantity: random(2) ? 1 + random(6) : (1 + random(4000)) / 1000,
      unitPriceTtc: random(20000) / 1000,
      taxRate: [0, 7, 13, 19][random(4)],
    }));
    const gross = computeFiscalTotals(items, 0).totalTtcMillimes;
    const ticket = computeFiscalTotals(items, random(gross + 1) / 1000);
    const ht = splitHt(ticket.lines, ticket.taxBreakdown);
    assert.equal(ht.reduce((sum, value) => sum + value, 0), ticket.totalHtMillimes);
    ht.forEach((value, index) => assert.ok(value >= 0 && value <= ticket.lines[index].netTtcMillimes));
  }
});

test('going back through movements restores stock and average cost', () => {
  const random = generator(5);
  for (let round = 0; round < 500; round++) {
    let state = { total: 10 + random(50), cost: (1 + random(9000)) / 1000 };
    const start = state;
    const movements = [];
    for (let step = 0; step < 12; step++) {
      if (random(3) > 0) {
        const quantity = 1 + random(Math.max(1, Math.floor(state.total / 3)));
        movements.push({ quantityDelta: -quantity, unitCost: state.cost });
        state = { total: state.total - quantity, cost: state.cost };
      } else {
        const quantity = 1 + random(40);
        const unitCost = (1 + random(9000)) / 1000;
        const cost = (state.total * state.cost + quantity * unitCost) / (state.total + quantity);
        movements.push({ quantityDelta: quantity, unitCost });
        state = { total: state.total + quantity, cost: Math.round(cost * 100000) / 100000 };
      }
    }
    const back = movements.reverse().reduce(undoMovement, state);
    assert.equal(back.total, start.total);
    assert.ok(Math.abs(back.cost - start.cost) < 0.01, `${back.cost} au lieu de ${start.cost}`);
  }
});

test('comparison periods', () => {
  const march = { from: '2028-03-01', to: '2028-03-07' };
  assert.deepEqual(comparedPeriod(march, 'previous'), { from: '2028-02-23', to: '2028-02-29' });
  assert.equal(comparedDay('2028-03-02', march, 'previous'), '2028-02-24');
  assert.deepEqual(comparedPeriod({ from: '2028-02-29', to: '2028-02-29' }, 'year'), {
    from: '2027-02-28',
    to: '2027-02-28',
  });
});

test('every report adds up to the daily closures', { timeout: 60000 }, async () => {
  const prisma = new PrismaClient();
  const [companyId, foreignId, branchId, foreignBranchId, amel, sami] = Array.from({ length: 6 }, randomUUID);
  const app = await NestFactory.create(AppModule, { logger: false });
  let started = false;
  try {
    for (const [id, branch] of [[companyId, branchId], [foreignId, foreignBranchId]]) {
      await prisma.company.create({ data: { id, name: `Rapports ${id}` } });
      await prisma.branch.create({ data: { id: branch, companyId: id, name: 'Centre' } });
    }
    for (const [id, firstName] of [[amel, 'Amel'], [sami, 'Sami']]) {
      await prisma.user.create({
        data: { id, companyId, firstName, email: `r-${id}@example.invalid`, password: 'x' },
      });
    }
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1');
    started = true;
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const call = async (method, path, body, options = {}) => {
      const { role = 'manager', id = amel, status = method === 'POST' ? 201 : 200, register, foreign } = options;
      const token = jwt.sign(
        {
          id,
          email: 'r@example.invalid',
          companyId: foreign ? foreignId : companyId,
          branchId: foreign ? foreignBranchId : branchId,
          roles: [role],
          permissions: [],
        },
        jwtSecret,
        { expiresIn: '5m' },
      );
      const response = await fetch(base + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(register ? { 'X-Cash-Register-Id': register } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      assert.equal(response.status, status, `${method} ${path}: ${text}`);
      return text ? JSON.parse(text) : undefined;
    };

    const family = await call('POST', '/product-families', { name: 'Textile' });
    const add = (name, price, extra) =>
      call('POST', '/products', { name, price, barcode: name, stock: 500, taxRate: 19, ...extra });
    const shirt = await add('Chemise', 30, { familyId: family.id, purchasePrice: 12.5 });
    const oil = await add('Huile', 7.35, { taxRate: 7, purchasePrice: 5.123 });
    const cheese = await add('Fromage', 12.5, { unit: 'kg', taxRate: 13 });
    const catalog = [shirt, oil, cheese];

    await call('GET', '/fiscal/reports/x');
    const main = branchId;
    const second = await call('POST', '/fiscal/registers', { name: 'Caisse 2', code: 'C2' }, { role: 'owner' });

    // Ventes au hasard : deux caisses, deux caissiers, remises, paiement mixte, retours.
    const random = generator(3);
    const today = tunis();
    const yesterday = new Date(`${tunis(-1)}T09:30:00+01:00`).toISOString();
    for (let index = 0; index < 24; index++) {
      const register = index % 3 ? main : second.id;
      const id = index % 2 ? sami : amel;
      const items = catalog
        .filter(() => random(3))
        .map((product) => ({
          productId: product.id,
          quantity: product === cheese ? (1 + random(2500)) / 1000 : 1 + random(4),
          expectedProductName: product.name,
          expectedUnitPrice: product.price,
          expectedTaxRate: product.taxRate,
        }));
      if (items.length === 0) continue;
      const sale = await call(
        'POST',
        '/sales',
        {
          id: randomUUID(),
          customerName: 'Client',
          discount: random(3) ? 0 : random(2500) / 1000,
          paymentMethod: random(2) ? 'cash' : 'card',
          items,
          ...(index % 5 === 0 ? { createdAt: yesterday } : {}),
        },
        { role: 'cashier', id, register },
      );
      if (index % 4 === 0) {
        const line = sale.items[0];
        await call(
          'POST',
          `/sales/${sale.id}/refunds`,
          { reason: 'Défaut', lines: [{ itemId: line.id, quantity: line.quantity, restock: index % 8 === 0 }] },
          { register },
        );
      }
      if (index === 7) await call('POST', `/sales/${sale.id}/refunds`, { reason: 'Annulée' }, { register });
    }

    const report = (query, options) => call('GET', `/reports/sales?${new URLSearchParams(query)}`, undefined, options);
    const period = { from: today, to: today };
    const before = await report({ ...period, basis: 'closure', groupBy: 'product' });
    assert.equal(before.rows.length, 0);
    assert.deepEqual([before.closures.count, before.closures.matches], [0, true]);

    const x = await call('GET', '/fiscal/reports/x');
    const closures = [];
    for (const register of [main, second.id]) {
      closures.push(await call('POST', `/fiscal/closures?registerId=${register}`, undefined, { role: 'owner' }));
    }
    const z = (key) => closures.reduce((sum, closure) => sum + closure[key], 0);
    assert.equal(z('netTtcMillimes'), x.netTtcMillimes);

    // Critère du lot : quel que soit le regroupement, les totaux sont ceux des Z.
    const add3 = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);
    for (const [basis, span] of [
      ['closure', period],
      ['operation', { from: tunis(-1), to: today }],
    ]) {
      for (const groupBy of ['product', 'family', 'user', 'register', 'hour', 'day']) {
        const result = await report({ ...span, basis, groupBy });
        const where = `${basis} / ${groupBy}`;
        for (const [key, closureKey] of [
          ['netMillimes', 'netTtcMillimes'],
          ['htMillimes', 'netHtMillimes'],
          ['taxMillimes', 'netTaxMillimes'],
          ['salesMillimes', 'salesTtcMillimes'],
          ['refundsMillimes', 'refundsTtcMillimes'],
        ]) {
          assert.equal(result.totals[key], z(closureKey), `${where} : total ${key}`);
          assert.equal(add3(result.rows, key), z(closureKey), `${where} : lignes ${key}`);
        }
        assert.equal(result.totals.saleCount, z('saleCount'), where);
        assert.equal(result.totals.refundCount, z('refundCount'), where);
        assert.equal(add3(result.rows, 'costMillimes'), result.totals.costMillimes, where);
        assert.equal(add3(result.payments, 'netMillimes'), z('netTtcMillimes'), where);
        assert.equal(result.closures?.matches ?? true, true, where);
        assert.deepEqual(result.outsideJournal, { count: 0, amountMillimes: 0 });
        if (['user', 'register', 'hour', 'day'].includes(groupBy)) {
          assert.equal(add3(result.rows, 'saleCount'), z('saleCount'), where);
        }
        if (groupBy === 'day') assert.equal(result.rows.length, basis === 'closure' ? 1 : 2);
        if (groupBy === 'register') {
          for (const closure of closures) {
            const row = result.rows.find((item) => item.key === closure.registerId);
            assert.equal(row.netMillimes, closure.netTtcMillimes);
          }
        }
        if (groupBy === 'user') {
          for (const name of ['Amel', 'Sami']) {
            const fiscal = closures
              .flatMap((closure) => closure.userBreakdown)
              .filter((entry) => entry.name === name)
              .reduce((sum, entry) => sum + entry.netMillimes, 0);
            assert.equal(result.rows.find((row) => row.label === name).netMillimes, fiscal);
          }
        }
        if (groupBy === 'family') {
          assert.deepEqual(result.rows.map((row) => row.label).sort(), ['Sans famille', 'Textile']);
        }
      }
    }
    const single = await report({ ...period, basis: 'closure', groupBy: 'product', registerId: second.id });
    assert.equal(single.totals.netMillimes, closures[1].netTtcMillimes);
    assert.equal(single.closures.matches, true);

    // Marge : coût figé à la vente ; un article abîmé reste à la charge du magasin.
    const products = (await report({ ...period, basis: 'closure', groupBy: 'product' })).rows;
    const items = await prisma.saleItem.findMany({
      where: { sale: { companyId } },
      include: { refundItems: true },
    });
    for (const product of [shirt, oil]) {
      const row = products.find((item) => item.key === String(product.id));
      const own = items.filter((item) => item.productId === product.id);
      const kept = own.map((item) => item.quantity - item.refundItems.reduce((sum, back) => sum + back.quantity, 0));
      const lost = own.map((item) =>
        item.quantity -
        item.refundItems.reduce((sum, back) => sum + (back.restocked ? back.quantity : 0), 0),
      );
      const total = (values) => values.reduce((sum, value) => sum + value, 0);
      assert.equal(row.quantity, total(kept));
      assert.equal(row.costMillimes, Math.round(total(lost) * product.purchasePrice * 1000));
      assert.equal(row.marginMillimes, row.htMillimes - row.costMillimes);
      assert.equal(row.uncostedHtMillimes, 0);
    }
    const unknown = products.find((item) => item.key === String(cheese.id));
    assert.deepEqual([unknown.marginMillimes, unknown.uncostedHtMillimes], [null, unknown.htMillimes]);

    // Comparaison, TVA et retours.
    const compared = await report({ ...period, groupBy: 'product', compare: 'previous' });
    const day0 = await report({ from: tunis(-1), to: tunis(-1), groupBy: 'product' });
    assert.equal(compared.comparison.totals.netMillimes, day0.totals.netMillimes);
    assert.equal(add3(compared.rows, 'comparedMillimes'), day0.totals.netMillimes);
    const query = new URLSearchParams({ ...period, basis: 'closure' });
    const vat = await call('GET', `/reports/vat?${query}`);
    const zTax = new Map();
    for (const entry of closures.flatMap((closure) => closure.taxBreakdown)) {
      zTax.set(entry.rate, (zTax.get(entry.rate) ?? 0) + entry.taxMillimes);
    }
    assert.deepEqual(vat.totals.map((row) => [row.rate, row.taxMillimes]), [...zTax].sort((a, b) => a[0] - b[0]));
    assert.equal(add3(vat.rows, 'htMillimes'), z('netHtMillimes'));
    const refunds = await call('GET', `/reports/refunds?${query}`);
    assert.equal(refunds.totalMillimes, z('refundsTtcMillimes'));
    assert.equal(refunds.rows.length, z('refundCount'));
    assert.ok(refunds.rows.every((row) => row.originalTicketNumber && row.items && row.reason));

    // Stock à une date : tout le mouvement du jour est déplacé, sauf l'entrée d'aujourd'hui.
    const stock = (search = '') => call('GET', `/reports/stock${search}`);
    const now = await stock();
    const levels = await prisma.product.findMany({ where: { companyId } });
    for (const row of now.rows) {
      assert.equal(row.quantity, levels.find((item) => item.id === row.productId).stock);
    }
    assert.equal(now.withoutCost, 1);
    assert.equal((await stock(`?warehouseId=${branchId}`)).totalCostMillimes, now.totalCostMillimes);
    await prisma.stockMovement.updateMany({
      where: { companyId },
      data: { createdAt: new Date(Date.now() - 2 * 86400000) },
    });
    await call('POST', '/inventory/documents', {
      id: randomUUID(), type: 'entry', warehouseId: branchId,
      lines: [{ productId: shirt.id, quantity: 100, unitCost: 20 }, { productId: oil.id, quantity: 5 }],
    });
    const later = await stock();
    assert.ok(later.rows.find((row) => row.productId === shirt.id).unitCost > 12.5);
    const past = await stock(`?date=${tunis(-1)}`);
    assert.deepEqual(past.rows, now.rows);
    assert.deepEqual((await stock(`?date=${today}`)).rows, later.rows);
    assert.deepEqual((await stock(`?date=${tunis(-10)}`)).rows, []);

    // Accès et saisies refusées.
    await report({ ...period, groupBy: 'product' }, { role: 'cashier', status: 403 });
    await report({ ...period, groupBy: 'product' }, { role: 'accountant' });
    const foreign = await report({ ...period, groupBy: 'product' }, { foreign: true });
    assert.equal(foreign.totals.netMillimes, 0);
    await call('GET', `/reports/stock?warehouseId=${branchId}`, undefined, { foreign: true, status: 404 });
    for (const bad of [
      { from: today, to: tunis(-1), groupBy: 'product' },
      { from: '2026-02-30', to: today, groupBy: 'product' },
      { from: '2020-01-01', to: today, groupBy: 'product' },
      { ...period, groupBy: 'colour' },
    ]) {
      await report(bad, { status: 400 });
    }
  } finally {
    if (started) await app.close();
    await purgeFiscal(prisma, [companyId, foreignId]);
    const scope = { where: { companyId: { in: [companyId, foreignId] } } };
    const ids = [
      ...(await prisma.sale.findMany({ ...scope, select: { id: true } })),
      ...(await prisma.payment.findMany({ ...scope, select: { id: true } })),
    ].map((row) => row.id);
    await prisma.syncOutbox.deleteMany({ where: { entityId: { in: ids } } });
    for (const model of ['stockMovement', 'refund', 'payment', 'sale', 'cashRegisterSession', 'user', 'cashRegister', 'branch']) {
      await prisma[model].deleteMany(scope);
    }
    await prisma.company.deleteMany({ where: { id: { in: [companyId, foreignId] } } });
    await prisma.$disconnect();
  }
});
