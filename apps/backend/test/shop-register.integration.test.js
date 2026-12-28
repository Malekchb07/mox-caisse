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
const {
  computeFiscalTotals,
  computeReturnTotals,
} = require('../dist/apps/backend/src/modules/fiscal/fiscal.math');
const pos = require('@caisse/types');
const { purgeFiscal } = require('./fiscal-test-utils');

const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';
const m = (value) => Math.round(value * 1000);
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

test('successive partial returns always add up to the original ticket', () => {
  let seed = 7;
  const random = (max) => (seed = (seed * 48271) % 2147483647) % max;
  for (let round = 0; round < 3000; round++) {
    const items = Array.from({ length: 1 + random(4) }, (_, index) => ({
      productId: index,
      name: `A${index}`,
      quantity: random(2) ? 1 + random(6) : (1 + random(4000)) / 1000,
      unitPriceTtc: random(20000) / 1000,
      taxRate: [0, 7, 13, 19][random(4)],
    }));
    const gross = computeFiscalTotals(items, 0).totalTtcMillimes;
    const sale = computeFiscalTotals(items, random(gross + 1) / 1000);
    const returned = items.map(() => 0);
    const sum = { totalTtcMillimes: 0, totalHtMillimes: 0, totalTaxMillimes: 0, grossTtcMillimes: 0 };
    for (let step = 0; step < 4; step++) {
      const now = items.map((item, index) => {
        const left = m(item.quantity) - m(returned[index]);
        return (step === 3 ? left : random(left + 1)) / 1000;
      });
      const totals = computeReturnTotals(
        items.map((item, index) => ({
          ...item,
          netMillimes: sale.lines[index].netTtcMillimes,
          returnedBefore: returned[index],
          returnedNow: now[index],
        })),
      );
      for (const line of totals.lines) assert.ok(line.netTtcMillimes >= 0 && line.discountMillimes >= -1);
      assert.equal(totals.totalHtMillimes + totals.totalTaxMillimes, totals.totalTtcMillimes);
      for (const key of Object.keys(sum)) sum[key] += totals[key];
      now.forEach((quantity, index) => (returned[index] = (m(returned[index]) + m(quantity)) / 1000));
    }
    for (const key of Object.keys(sum)) assert.equal(sum[key], sale[key], `${key}, essai ${round}`);
  }
});

test('scale labels', () => {
  const formats = [
    { prefix: '20', codeLength: 5, content: 'weight' },
    { prefix: '21', codeLength: 5, content: 'price' },
  ];
  const ean = (body) => {
    const key = [...body].reduce((sum, digit, i) => sum + digit * (i % 2 ? 3 : 1), 0);
    return body + ((10 - (key % 10)) % 10);
  };
  const products = [{ barcode: '00042' }, { barcode: '2100043' }, { barcode: '44' }];
  const weight = pos.decodeScaleBarcode(ean('200004200355'), formats);
  assert.equal(pos.findScaleProduct(products, weight), products[0]);
  assert.equal(pos.scaleQuantity(weight, 4.2), 0.355);
  const price = pos.decodeScaleBarcode(ean('210004301491'), formats);
  assert.equal(pos.findScaleProduct(products, price), products[1]);
  assert.equal(pos.scaleQuantity(price, 4.2), 0.355);
  assert.equal(pos.findScaleProduct(products, { ...weight, code: '00044' }), products[2]);
  assert.equal(pos.decodeScaleBarcode(ean('300004200355'), formats), null);
  assert.equal(pos.decodeScaleBarcode('2000042003550', formats), null);
});

test(
  'shop register: mixed payment, partial returns, promotions, drawer count, safe, Z and chain',
  { timeout: 60000 },
  async () => {
    const prisma = new PrismaClient();
    const [companyId, otherCompanyId, branchId, otherBranchId, userId] = Array.from({ length: 5 }, randomUUID);
    const app = await NestFactory.create(AppModule, { logger: false });
    let started = false;
    try {
      await prisma.company.create({ data: { id: companyId, name: `Magasin ${companyId}` } });
      await prisma.company.create({ data: { id: otherCompanyId, name: `Autre ${companyId}` } });
      await prisma.branch.create({ data: { id: branchId, companyId, name: 'Centre' } });
      await prisma.branch.create({ data: { id: otherBranchId, companyId: otherCompanyId, name: 'X' } });
      await prisma.user.create({
        data: { id: userId, companyId, email: `shop-${userId}@example.invalid`, password: 'x', firstName: 'Amel' },
      });
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
      await app.listen(0, '127.0.0.1');
      started = true;
      const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
      const call = async (role, method, path, body, status = method === 'POST' ? 201 : 200, foreign = false) => {
        const token = jwt.sign(
          {
            id: userId,
            email: 'shop@example.invalid',
            companyId: foreign ? otherCompanyId : companyId,
            branchId: foreign ? otherBranchId : branchId,
            roles: [role],
            permissions: [],
          },
          jwtSecret,
          { expiresIn: '5m' },
        );
        const response = await fetch(base + path, {
          method,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await response.text();
        assert.equal(response.status, status, `${method} ${path}: ${text}`);
        try {
          return JSON.parse(text);
        } catch {
          return text;
        }
      };
      const boss = (...args) => call('manager', ...args);

      // Modes de paiement : un nouveau mode, les espèces protégées.
      const luncheon = await boss('POST', '/pos/payment-modes', { name: 'Chèque-repas Midi', kind: 'voucher' });
      await boss('POST', '/pos/payment-modes', { name: 'chèque-repas midi', kind: 'other' }, 409);
      await boss('POST', '/pos/payment-modes', { name: 'Caisse 2', kind: 'cash' }, 400);
      const modes = await boss('GET', '/pos/payment-modes');
      assert.equal(modes.length, 6);
      await boss('PATCH', `/pos/payment-modes/${modes.find((mode) => mode.code === 'cash').id}`, { isActive: false }, 400);
      await boss('PATCH', `/pos/payment-modes/${modes.find((mode) => mode.code === 'cheque').id}`, { isActive: false });
      await call('cashier', 'POST', '/pos/payment-modes', { name: 'Z', kind: 'other' }, 403);
      await call('owner', 'PATCH', `/pos/payment-modes/${luncheon.id}`, { name: 'pris' }, 404, true);

      const add = (name, price, extra) =>
        boss('POST', '/products', { name, price, barcode: name, category: 'Divers', stock: 100, taxRate: 19, ...extra });
      const shirt = await add('Chemise', 30);
      const oil = await add('Huile', 7.35, { taxRate: 7 });
      const cheese = await add('Fromage', 12.5, { unit: 'kg', taxRate: 13 });
      const stock = async (item) =>
        (await boss('GET', '/products')).find((row) => row.id === item.id).stock;

      // Touches directes et balances.
      await boss('PUT', '/pos/quick-keys', { keys: [{ productId: oil.id, label: 'Huile', color: '#aa3300' }, { productId: shirt.id }] });
      await boss('PUT', '/pos/quick-keys', { keys: [{ productId: 999999999 }] }, 404);
      await boss('PUT', '/pos/scale-formats', { formats: [{ prefix: '20', codeLength: 5, content: 'weight' }] });
      await boss('PUT', '/pos/scale-formats', { formats: [{ prefix: '61', codeLength: 5, content: 'weight' }] }, 400);
      const config = await call('cashier', 'GET', '/pos/config');
      assert.deepEqual(config.quickKeys.map((key) => key.productId), [oil.id, shirt.id]);
      assert.equal(config.scaleFormats[0].prefix, '20');
      assert.ok(!config.paymentModes.some((mode) => mode.code === 'cheque'));

      const session = await call('owner', 'POST', '/cash-register/sessions', { openingFloat: 50 });
      const sell = (items, body = {}, status) =>
        call('cashier', 'POST', '/sales', { id: randomUUID(), customerName: 'Client', discount: 0, items, ...body }, status);

      // Critère du lot : une vente payée en deux modes, avec remise, retournée en partie.
      const items = [
        { productId: shirt.id, quantity: 2 },
        { productId: oil.id, quantity: 3 },
        { productId: cheese.id, quantity: 0.355 },
      ];
      const total = 60 + 22.05 + 4.438 - 5;
      const saleBody = {
        id: randomUUID(),
        discount: 5,
        payments: [
          { code: luncheon.code, amount: 40, reference: 'TR-118' },
          { code: 'cash', amount: (m(total) - 40000) / 1000 },
        ],
        amountReceived: 50,
      };
      await sell(items, { ...saleBody, id: randomUUID(), payments: [{ code: 'cash', amount: 40 }] }, 400);
      await sell(items, { ...saleBody, id: randomUUID(), payments: [{ code: 'inconnu', amount: total }] }, 400);
      await sell(items, { ...saleBody, id: randomUUID(), amountReceived: 1 }, 400);
      const sale = await sell(items, saleBody);
      assert.equal(sale.paymentMethod, 'mixed');
      assert.equal(m(sale.amount), m(total));
      assert.equal(m(sale.change), 50000 - (m(total) - 40000));
      assert.equal(sale.items.reduce((sum, item) => sum + m(item.netTotal), 0), m(total));
      assert.equal((await sell(items, saleBody)).id, sale.id);
      await sell(items, { ...saleBody, payments: [...saleBody.payments].map((p, i) => ({ ...p, amount: i ? p.amount - 1 : 41 })) }, 409);
      const record = await prisma.fiscalRecord.findFirstOrThrow({ where: { saleId: sale.id, operationType: 'sale' } });
      const ticket = JSON.stringify(await boss('GET', `/fiscal/records/${record.id}/ticket`));
      assert.match(ticket, /Chèque-repas Midi/);
      assert.match(ticket, /TR-118/);

      const line = (item, from = sale) => from.items.find((row) => row.productId === item.id).id;
      const giveBack = (body, status) => boss('POST', `/sales/${sale.id}/refunds`, { reason: 'Taille', ...body }, status);
      await call('cashier', 'POST', `/sales/${sale.id}/refunds`, { reason: 'x' }, 403);
      await giveBack({ lines: [{ itemId: line(shirt), quantity: 3 }] }, 400);
      await giveBack({ lines: [{ itemId: line(shirt), quantity: 0.5 }] }, 400);
      await giveBack({ lines: [{ itemId: randomUUID(), quantity: 1 }] }, 400);
      const back = { id: randomUUID(), lines: [{ itemId: line(shirt), quantity: 1 }] };
      const preview = pos.returnAmount(sale.items.find((row) => row.productId === shirt.id), 1);
      const first = await giveBack(back);
      assert.equal(first.refundedAmount, preview);
      await giveBack(back); // renvoi : rien de plus
      assert.equal(first.status, 'completed');
      assert.equal(first.refund, undefined);
      assert.equal(first.refunds.length, 1);
      assert.equal(await stock(shirt), 99);
      // Rendu en espèces au choix du responsable, article abîmé non remis en stock.
      const cheeseBack = m(sale.items.find((row) => row.productId === cheese.id).netTotal) / 1000;
      const second = await giveBack({
        lines: [{ itemId: line(cheese), quantity: 0.355, restock: false }],
        paymentCode: 'cash',
      });
      assert.equal(await stock(cheese), 99.645);
      assert.equal(m(second.refundedAmount), m(first.refundedAmount) + m(cheeseBack));
      const page = await boss('GET', '/sales?paymentMethod=voucher');
      assert.equal(JSON.stringify(page).includes(sale.id), true);

      // Deux retours simultanés du même article : un seul passe.
      const race = await Promise.allSettled([1, 2].map(() => giveBack({ lines: [{ itemId: line(shirt), quantity: 1 }] })));
      assert.equal(race.filter((result) => result.status === 'fulfilled').length, 1);
      assert.equal(await stock(shirt), 100);

      let x = await boss('GET', '/fiscal/reports/x');
      const net = (report, code) => report.paymentBreakdown.find((row) => row.method === code)?.netMillimes ?? 0;
      const refunded = await prisma.refund.findMany({ where: { saleId: sale.id } });
      const returnedTotal = refunded.reduce((sum, refund) => sum + m(refund.amount), 0);
      const cashBack = refunded.reduce((sum, refund) => sum + m(refund.cashAmount), 0);
      assert.equal(net(x, luncheon.code), 40000 - (returnedTotal - cashBack));
      assert.equal(net(x, 'cash'), m(total) - 40000 - cashBack);

      // Le reste : la vente devient entièrement retournée, au millime près.
      const rest = await giveBack({});
      assert.equal(rest.status, 'cancelled');
      assert.equal(m(rest.refundedAmount), m(total));
      assert.equal(m(rest.refund.amount), m(total));
      await giveBack({ lines: [{ itemId: line(oil), quantity: 1 }] }, 400);

      // Promotion datée : prix du jour, vente hors ligne au prix de sa date.
      const promo = { name: 'Soldes', type: 'percent', value: 20, startDate: day(-3), endDate: day(3), productIds: [shirt.id], familyIds: [] };
      const promotion = await boss('POST', '/pos/promotions', promo);
      await boss('POST', '/pos/promotions', { ...promo, endDate: day(-9) }, 400);
      await boss('POST', '/pos/promotions', { ...promo, value: 120 }, 400);
      await call('owner', 'DELETE', `/pos/promotions/${promotion.id}`, undefined, 404, true);
      const seen = (await call('cashier', 'GET', '/products')).find((row) => row.id === shirt.id);
      assert.equal(pos.activePromotion(seen).price, 24);
      const promoSale = await sell([{ productId: shirt.id, quantity: 1 }], { paymentMethod: 'card' });
      assert.deepEqual(
        [promoSale.amount, promoSale.items[0].promotionName, promoSale.items[0].listPrice],
        [24, 'Soldes', 30],
      );
      await boss('PUT', `/pos/promotions/${promotion.id}`, { ...promo, endDate: day(-1) });
      const offline = (price, at, status) =>
        sell(
          [{ productId: shirt.id, quantity: 1, expectedProductName: 'Chemise', expectedUnitPrice: price, expectedTaxRate: 19 }],
          { paymentMethod: 'cash', createdAt: at },
          status,
        );
      await offline(24, new Date().toISOString(), 409);
      await offline(24, new Date(Date.now() - 2 * 86400000).toISOString());

      // Vente d'avant les retours partiels : ni total net par ligne, ni ventilation du paiement.
      const old = await prisma.sale.create({
        data: {
          id: randomUUID(), companyId, branchId, customerName: 'Ancien', subtotal: 20, discount: 0.01, amount: 19.99,
          paymentMethod: 'card', status: 'completed',
          items: { create: [1, 2, 3].map((n) => ({ productName: `Vieux ${n}`, unitPrice: n === 3 ? 6 : 7, quantity: 1, lineTotal: n === 3 ? 6 : 7, taxRate: 19 })) },
          payments: { create: { companyId, branchId, amount: 19.99, method: 'card', status: 'approved' } },
        },
      });
      const oldView = await boss('GET', `/sales/${old.id}`);
      let oldBack = 0;
      for (const item of oldView.items) {
        const result = await boss('POST', `/sales/${old.id}/refunds`, { reason: 'Vieux', lines: [{ itemId: item.id, quantity: 1 }] });
        oldBack = m(result.refundedAmount) - oldBack;
        assert.equal(oldBack, m(pos.returnAmount(item, 1)));
        oldBack = m(result.refundedAmount);
      }
      assert.equal(oldBack, 19990);
      // Ancien remboursement sans détail : la vente ne peut plus rien rendre.
      const legacyRefunded = await prisma.sale.create({
        data: {
          id: randomUUID(), companyId, branchId, customerName: 'Ancien', subtotal: 5, amount: 5, status: 'completed',
          items: { create: { productName: 'Vieux', unitPrice: 5, quantity: 1, lineTotal: 5, taxRate: 19 } },
          refunds: { create: { companyId, branchId, amount: 5, reason: 'Avant', userId } },
        },
        include: { items: true },
      });
      const legacyLine = { itemId: legacyRefunded.items[0].id, quantity: 1 };
      await boss('POST', `/sales/${legacyRefunded.id}/refunds`, { reason: 'x', lines: [legacyLine] }, 400);
      assert.equal((await boss('GET', `/sales/${legacyRefunded.id}`)).items[0].returnedQuantity, 1);

      // Paiements : lecture limitée à l'entreprise, plus aucune écriture directe.
      assert.equal((await call('owner', 'GET', '/payments', undefined, 200, true)).length, 0);
      const payments = await boss('GET', '/payments');
      assert.ok(payments.length >= 4);
      await call('owner', 'GET', `/payments/${payments[0].id}`, undefined, 404, true);
      await boss('DELETE', `/payments/${payments[0].id}`, undefined, 404);

      // Caisse centrale et comptage par coupure.
      await boss('POST', '/cash-register/safe/movements', { type: 'withdrawal', amount: 1, note: 'vide' }, 409);
      await boss('POST', '/cash-register/safe/movements', { type: 'contribution', amount: 100, note: 'Apport' });
      const transfer = (direction, amount, status) =>
        call('owner', 'POST', `/cash-register/sessions/${session.id}/safe-transfers`, { direction, amount }, status);
      await transfer('to_safe', 5000, 400);
      await transfer('from_safe', 30);
      const drawer = await transfer('to_safe', 20);
      // 50 de fond + 24 de vente ; la vente retournée s'annule sauf ce qui a été rendu en espèces.
      const allBack = await prisma.refund.findMany({ where: { saleId: sale.id } });
      const allCash = allBack.reduce((sum, refund) => sum + m(refund.cashAmount), 0);
      assert.equal(m(drawer.expectedCash), 50000 + (m(total) - 40000) - allCash + 24000 + 30000 - 20000);
      const count = [{ value: 20, count: 4 }, { value: 0.005, count: 2 }];
      const close = (body, status) => call('owner', 'POST', `/cash-register/sessions/${session.id}/close`, body, status);
      await close({ count: [{ value: 3, count: 1 }] }, 400);
      await close({ count, safeDeposit: 90 }, 400);
      const closed = await close({ count, safeDeposit: 60 });
      assert.equal(closed.closingCash, 80.01);
      assert.equal(m(closed.difference), 80010 - m(drawer.expectedCash));
      const safe = await boss('GET', '/cash-register/safe');
      assert.equal(safe.balance, 100 - 30 + 20 + 60);
      assert.equal((await call('owner', 'GET', '/cash-register/safe', undefined, 200, true)).balance, 0);

      // Z juste et chaîne vérifiée.
      x = await boss('GET', '/fiscal/reports/x');
      assert.equal(net(x, 'cash') + net(x, luncheon.code) + net(x, 'card'), 48000 - 19990);
      const z = await call('owner', 'POST', '/fiscal/closures', {});
      assert.ok(z.id ?? z.closure?.id, JSON.stringify(z).slice(0, 200));
      const verdict = await call('owner', 'POST', '/fiscal/verify', {});
      assert.deepEqual(verdict.anomalies, []);
    } finally {
      if (started) await app.close();
      await purgeFiscal(prisma, [companyId, otherCompanyId]);
      const scope = { where: { companyId: { in: [companyId, otherCompanyId] } } };
      const ids = [
        ...(await prisma.sale.findMany({ ...scope, select: { id: true } })),
        ...(await prisma.payment.findMany({ ...scope, select: { id: true } })),
      ].map((row) => row.id);
      await prisma.syncOutbox.deleteMany({ where: { entityId: { in: ids } } });
      for (const model of ['stockMovement', 'refund', 'payment', 'sale', 'cashRegisterSession', 'user', 'cashRegister', 'branch']) {
        await prisma[model].deleteMany(scope);
      }
      await prisma.company.deleteMany({ where: { id: { in: [companyId, otherCompanyId] } } });
      await prisma.$disconnect();
    }
  },
);
