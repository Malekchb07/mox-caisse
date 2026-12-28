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
const { addMonths, randomCode } = require('../dist/apps/backend/src/modules/loyalty/loyalty.common');
const { isValidEan13, pointsState } = require('../dist/packages/types/src');
const { purgeFiscal } = require('./fiscal-test-utils');

const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';
const day = (offset = 0) =>
  new Date(Date.now() + 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

test('points : ordre de dépense, expiration et reprise', () => {
  const entry = (points, at, expiresDay = null) => ({ points, day: at, expiresDay });
  const state = (entries, at) => pointsState(entries, at);
  assert.deepEqual(state([], '2026-01-01'), { points: 0, nextExpiry: null });
  const rows = [
    entry(10, '2026-01-01', '2026-06-30'),
    entry(20, '2026-02-01', '2026-03-31'),
    entry(-15, '2026-02-10'),
  ];
  // Les points de février, qui finissent plus tôt, partent les premiers.
  assert.deepEqual(state(rows, '2026-03-01'), { points: 15, nextExpiry: { day: '2026-03-31', points: 5 } });
  assert.deepEqual(state(rows, '2026-04-01'), { points: 10, nextExpiry: { day: '2026-06-30', points: 10 } });
  assert.equal(state(rows, '2026-07-01').points, 0);
  // Un point expiré ne peut pas être dépensé après sa fin.
  assert.equal(state([...rows, entry(-12, '2026-04-05')], '2026-04-06').points, -2);
  // Une reprise sur des points déjà dépensés reste due sur les achats suivants.
  const debt = [entry(10, '2026-01-01'), entry(-10, '2026-01-02'), entry(-4, '2026-01-03')];
  assert.equal(state(debt, '2026-01-04').points, -4);
  assert.equal(state([...debt, entry(10, '2026-01-05')], '2026-01-05').points, 6);

  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-08-31', 12), '2027-08-31');
  assert.equal(addMonths('2026-12-15', 2), '2027-02-15');
  for (let round = 0; round < 200; round += 1) assert.ok(isValidEan13(randomCode('99')));
});

test('cartes, points, bons, crédit magasin et abonnements', { timeout: 60000 }, async () => {
  const prisma = new PrismaClient();
  const [companyId, foreignCompanyId, branchId, foreignBranchId] = Array.from({ length: 4 }, randomUUID);
  const users = {};
  let app;
  try {
    for (const [company, branch] of [[companyId, branchId], [foreignCompanyId, foreignBranchId]]) {
      await prisma.company.create({ data: { id: company, name: `Fidélité ${company}` } });
      await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Centre' } });
    }
    for (const [key, role, company, branch] of [
      ['owner', 'owner', companyId, branchId],
      ['manager', 'manager', companyId, branchId],
      ['accountant', 'accountant', companyId, branchId],
      ['cashier', 'cashier', companyId, branchId],
      ['foreign', 'owner', foreignCompanyId, foreignBranchId],
    ]) {
      const id = randomUUID();
      const email = `${id}@example.invalid`;
      await prisma.user.create({
        data: { id, companyId: company, defaultBranchId: branch, email, password: 'x', firstName: key },
      });
      users[key] = jwt.sign(
        { id, email, companyId: company, branchId: branch, roles: [role], permissions: [] },
        jwtSecret,
        { expiresIn: '5m' },
      );
    }
    app = await NestFactory.create(AppModule, { logger: false });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const call = async (user, method, path, body, status = method === 'POST' ? 201 : 200) => {
      const response = await fetch(base + path, {
        method,
        headers: { Authorization: `Bearer ${users[user]}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      assert.equal(response.status, status, `${method} ${path}: ${text}`);
      return text ? JSON.parse(text) : undefined;
    };

    const add = (name, price, extra = {}) =>
      call('manager', 'POST', '/products', {
        name, price, barcode: `${name}-${companyId}`, stock: 100, taxRate: 19, ...extra,
      });
    const shirt = await add('Chemise', 60);
    const pass = await add('Carnet', 50);
    const flour = await add('Farine', 2, { unit: 'kg' });
    const client = await call('manager', 'POST', '/customer-accounts', { name: 'Leïla', phone: '20 111 000' });
    const other = await call('manager', 'POST', '/customer-accounts', { name: 'Sami' });

    const sell = (items, payments, extra = {}, status = 201, user = 'cashier') =>
      call(user, 'POST', '/sales', {
        id: randomUUID(),
        customerName: 'Client',
        customerId: client.id,
        discount: 0,
        createdAt: new Date().toISOString(),
        items: items.map(([product, quantity]) => ({ productId: product.id, quantity })),
        payments,
        ...extra,
      }, status);
    const refund = (sale, quantity, paymentCode, status = 201, id = randomUUID()) =>
      call('manager', 'POST', `/sales/${sale.id}/refunds`, {
        id, reason: 'Essai', lines: [{ itemId: sale.items[0].id, quantity }],
        ...(paymentCode ? { paymentCode } : {}),
      }, status);
    const cash = (amount) => ({ code: 'cash', amount });
    const loyalty = (id = client.id) => call('cashier', 'GET', `/loyalty/customers/${id}`);
    const points = async (id) => (await loyalty(id)).points;

    // --- Sans programme, rien n'est compté.
    await sell([[shirt, 1]], [cash(60)]);
    assert.equal(await points(), 0);
    const program = {
      isActive: true, amountPerPoint: 1, pointsPerVoucher: 100, voucherValue: 5,
      voucherDays: 10, pointsMonths: 12, storeCreditDays: 30,
    };
    await call('manager', 'PUT', '/loyalty/program', program, 403);
    await call('owner', 'PUT', '/loyalty/program', { ...program, amountPerPoint: 0 }, 400);
    await call('owner', 'PUT', '/loyalty/program', program);
    await call('owner', 'PUT', '/loyalty/program', program);
    const config = await call('cashier', 'GET', '/pos/config');
    const modes = config.paymentModes.filter((mode) => mode.kind === 'store_credit');
    assert.equal(modes.length, 1, 'le mode « Bon d’achat » est ajouté une seule fois');
    assert.equal(config.loyalty.isActive, true);
    const voucher = modes[0].code;
    const bon = (code, amount) => ({ code: voucher, amount, reference: code });

    // --- Points : gagnés à l'achat, repris au retour, sans double compte au renvoi.
    const first = await sell([[shirt, 2]], [cash(120)]);
    assert.equal(await points(), 120);
    await call('cashier', 'POST', '/sales', {
      id: first.id, customerName: 'Client', customerId: client.id, discount: 0,
      createdAt: first.createdAt, payments: [cash(120)],
      items: [{ productId: shirt.id, quantity: 2 }],
    });
    assert.equal(await points(), 120);
    const returnId = randomUUID();
    await refund(first, 1, undefined, 201, returnId);
    await refund(first, 1, undefined, 201, returnId);
    assert.equal(await points(), 60);
    await sell([[shirt, 1]], [cash(60)]);
    assert.equal(await points(), 120);
    await sell([[shirt, 1]], [cash(60)], { customerId: undefined });
    assert.equal(await points(), 120);

    // --- Échange contre un bon : une seule fois, même à deux caisses.
    const convert = (id, count, status, user = 'cashier') =>
      call(user, 'POST', `/loyalty/customers/${client.id}/convert`, { id, count }, status);
    await convert(randomUUID(), 2, 400);
    await convert(randomUUID(), 1, 404, 'foreign');
    const converted = randomUUID();
    const race = await Promise.all(
      [converted, randomUUID()].map((id) =>
        fetch(`${base}/loyalty/customers/${client.id}/convert`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${users.cashier}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, count: 1 }),
        }).then(async (response) => [response.status, await response.json()]),
      ),
    );
    assert.deepEqual(race.map(([status]) => status).sort(), [201, 400]);
    const reward = race.find(([status]) => status === 201)[1];
    assert.equal((await convert(reward.id, 1)).code, reward.code);
    assert.deepEqual([reward.amount, reward.expiresDay, reward.kind], [5, day(10), 'reward']);
    assert.equal(await points(), 20);

    // --- Paiement par bon : code exact, solde suivi, pas de points sur la part du bon.
    await sell([[shirt, 1]], [bon('', 60)], {}, 400);
    await sell([[shirt, 1]], [bon('9900000000000', 5), cash(55)], {}, 400);
    await sell([[shirt, 1]], [bon(reward.code, 6), cash(54)], {}, 409);
    const spaced = `${reward.code.slice(0, 4)} ${reward.code.slice(4)}`;
    const paid = await sell([[shirt, 1]], [bon(spaced, 5), cash(55)]);
    assert.equal(await points(), 75);
    await sell([[shirt, 1]], [bon(reward.code, 5), cash(55)], {}, 409);
    assert.equal((await call('cashier', 'GET', `/loyalty/vouchers/by-code/${reward.code}`)).state, 'spent');
    await call('foreign', 'GET', `/loyalty/vouchers/by-code/${reward.code}`, undefined, 404);

    // --- Retour : la part du bon revient en crédit magasin, jamais en argent.
    await refund(paid, 1, 'cash', 400);
    const back = await refund(paid, 1);
    const parts = back.refunds[0].payments;
    assert.deepEqual(parts.map((part) => [part.kind, part.amount]), [['store_credit', 5], ['cash', 55]]);
    const credit = await call('cashier', 'GET', `/loyalty/vouchers/by-code/${parts[0].reference}`);
    assert.deepEqual([credit.kind, credit.balance, credit.expiresDay], ['credit', 5, day(30)]);
    assert.equal(await points(), 20);
    await call('manager', 'POST', `/loyalty/vouchers/${credit.id}/cancel`, undefined, 400);

    // --- Achat en espèces rendu en crédit magasin, dépensé en deux fois.
    const bought = await sell([[shirt, 1]], [cash(60)], { customerId: undefined });
    const swapped = await refund(bought, 1, voucher);
    const store = swapped.refunds[0].payments[0].reference;
    await sell([[pass, 1]], [bon(store, 50)], { customerId: undefined });
    assert.equal((await call('cashier', 'GET', `/loyalty/vouchers/by-code/${store}`)).balance, 10);
    const simultaneous = await Promise.allSettled(
      [0, 1].map(() => sell([[shirt, 1]], [bon(store, 10), cash(50)], { customerId: undefined })),
    );
    assert.equal(simultaneous.filter((result) => result.status === 'fulfilled').length, 1);

    // --- Vente hors ligne reçue plus tard : elle a eu lieu, elle est gardée et signalée.
    await sell([[shirt, 1]], [bon(store, 10), cash(50)], {
      customerId: undefined, createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    assert.equal(
      await prisma.fiscalAuditEvent.count({ where: { companyId, type: 'late_voucher_conflict' } }), 1,
    );

    // --- Bon offert : gérant seulement, annulable tant qu'il n'a pas servi.
    const gift = { id: randomUUID(), amount: 15, note: 'Geste commercial', customerId: client.id, expiresDay: day(3) };
    await call('cashier', 'POST', '/loyalty/vouchers', gift, 403);
    await call('manager', 'POST', '/loyalty/vouchers', { ...gift, expiresDay: day(-1) }, 400);
    const offered = await call('manager', 'POST', '/loyalty/vouchers', gift);
    assert.equal((await call('manager', 'POST', '/loyalty/vouchers', gift)).code, offered.code);
    await prisma.voucher.update({ where: { id: offered.id }, data: { expiresDay: day(-1) } });
    await sell([[shirt, 1]], [bon(offered.code, 15), cash(45)], {}, 409);
    await prisma.voucher.update({ where: { id: offered.id }, data: { expiresDay: day(3) } });

    // --- Annuler un bon de fidélité rend les points.
    const adjust = (value, status = 204) =>
      call('manager', 'POST', `/loyalty/customers/${client.id}/adjust`, { id: randomUUID(), points: value, note: 'Erreur' }, status);
    await adjust(-1000, 400);
    await adjust(100);
    const second = await convert(randomUUID(), 1);
    assert.equal(await points(), 20);
    await call('manager', 'POST', `/loyalty/vouchers/${second.id}/cancel`);
    await call('manager', 'POST', `/loyalty/vouchers/${second.id}/cancel`);
    assert.equal(await points(), 120);

    // --- Cartes : un numéro, un client.
    const card = (id, number, status, user = 'cashier') =>
      call(user, 'POST', `/loyalty/customers/${id}/cards`, number ? { number } : {}, status);
    assert.equal((await card(client.id, 'abc-0001')).number, 'ABC-0001');
    await card(other.id, 'ABC-0001', 409);
    await card(other.id, offered.code, 400);
    await card(other.id, 'a b', 400);
    const drawn = (await card(other.id)).number;
    assert.ok(isValidEan13(drawn) && drawn.startsWith('98'));
    const till = await call('cashier', 'GET', '/customers');
    assert.deepEqual(till.find((row) => row.id === client.id).cards, ['ABC-0001']);
    await call('manager', 'DELETE', `/loyalty/customers/${client.id}/cards/ABC-0001`, undefined, 204);
    await call('foreign', 'GET', `/loyalty/customers/${client.id}`, undefined, 404);

    // --- Abonnements : ouverts par la vente, suivis, raccourcis par un retour.
    const plan = { productId: pass.id, durationDays: 30, uses: 2, discountRate: 10, isActive: true };
    await call('cashier', 'PUT', '/loyalty/plans', plan, 403);
    await call('manager', 'PUT', '/loyalty/plans', { ...plan, productId: flour.id }, 400);
    await call('manager', 'PUT', '/loyalty/plans', plan);
    assert.deepEqual((await call('cashier', 'GET', '/pos/config')).loyalty.subscriptionProductIds, [pass.id]);
    const sold = await sell([[pass, 1]], [cash(50)]);
    const renewed = await sell([[pass, 2]], [cash(100)]);
    const all = async () => (await call('manager', 'GET', '/loyalty/subscriptions')).reverse();
    let [current, next] = await all();
    assert.deepEqual([current.startDay, current.endDay, current.state], [day(), day(29), 'active']);
    assert.deepEqual([next.startDay, next.endDay, next.uses, next.state], [day(30), day(89), 4, 'upcoming']);
    assert.equal((await loyalty()).subscriptions.length, 1);
    const visit = (id, status, visitId = randomUUID()) =>
      call('cashier', 'POST', `/loyalty/subscriptions/${id}/visits`, { id: visitId }, status);
    const visitId = randomUUID();
    await visit(current.id, 201, visitId);
    assert.equal((await visit(current.id, 201, visitId)).used, 1);
    assert.equal((await visit(current.id)).state, 'used');
    await visit(current.id, 400);
    await visit(next.id, 400);
    await call('cashier', 'POST', `/loyalty/subscriptions/${current.id}/visits/cancel`, undefined, 403);
    assert.equal((await call('manager', 'POST', `/loyalty/subscriptions/${current.id}/visits/cancel`)).used, 1);
    await refund(renewed, 1);
    [current, next] = await all();
    assert.deepEqual([next.endDay, next.uses], [day(59), 2]);
    await refund(renewed, 1);
    [current, next] = await all();
    assert.equal(next.state, 'cancelled');
    // Vendu sans client : gardé, puis attribué une seule fois.
    await sell([[pass, 1]], [cash(50)], { customerId: undefined });
    const orphan = (await all()).at(-1);
    assert.equal(orphan.customer, null);
    const assign = (status) =>
      call('manager', 'POST', `/loyalty/subscriptions/${orphan.id}/assign`, { customerId: other.id }, status);
    await assign(204);
    await assign(409);

    // --- À prévenir : seulement avec l'accord du client, et une seule fois.
    let list = await call('manager', 'GET', '/loyalty/notices');
    assert.deepEqual([list.notices.length, list.withoutConsent], [0, 1]);
    await call('manager', 'PUT', `/customer-accounts/${client.id}`, { messagesConsentDay: day() });
    list = await call('manager', 'GET', '/loyalty/notices');
    assert.deepEqual(list.notices.map((notice) => notice.key.split(':')[0]).sort(), ['reach', 'voucher']);
    assert.ok(list.notices[0].message.includes(offered.code));
    for (const notice of list.notices) {
      await call('manager', 'POST', '/loyalty/notices', { key: notice.key }, 204);
    }
    assert.equal((await call('manager', 'GET', '/loyalty/notices')).notices.length, 0);

    // --- Droits, listes et suppression.
    assert.ok((await call('accountant', 'GET', '/loyalty/vouchers')).length >= 4);
    assert.equal((await call('foreign', 'GET', '/loyalty/vouchers')).length, 0);
    await call('accountant', 'GET', '/loyalty/notices', undefined, 403);
    const members = await call('accountant', 'GET', '/loyalty/members');
    const member = members.find((row) => row.customer.id === client.id);
    assert.deepEqual([member.points, member.vouchers], [await points(), 20]);
    await call('owner', 'DELETE', `/customers/${client.id}`, undefined, 409);
    const chain = await call('owner', 'POST', '/fiscal/verify');
    assert.equal(chain.anomalies.length, 0);
    assert.ok(sold.id);
  } finally {
    if (app) await app.close();
    const companies = [companyId, foreignCompanyId];
    const where = { companyId: { in: companies } };
    await purgeFiscal(prisma, companies);
    await prisma.stockMovement.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.refund.deleteMany({ where });
    await prisma.sale.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.cashRegisterSession.deleteMany({ where });
    await prisma.cashRegister.deleteMany({ where });
    await prisma.client.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.branch.deleteMany({ where });
    await prisma.company.deleteMany({ where: { id: { in: companies } } });
    await prisma.$disconnect();
  }
});
