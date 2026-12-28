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
const { tunisianPhone, zoneFee } = require('../dist/packages/types/src');
const { purgeFiscal } = require('./fiscal-test-utils');

const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';

test('téléphone tunisien et frais de livraison', () => {
  for (const raw of ['20 111 222', '+216 20111222', '00216-20.111.222', '21620111222']) {
    assert.equal(tunisianPhone(raw), '20111222', raw);
  }
  // 21 620 111 est un numéro à huit chiffres, pas un indicatif.
  assert.equal(tunisianPhone('21 620 111'), '21620111');
  for (const raw of ['', '1234', '0612345678', '10111222']) assert.equal(tunisianPhone(raw), null, raw);
  assert.equal(zoneFee({ fee: 7, freeFrom: 100 }, 99.999), 7);
  assert.equal(zoneFee({ fee: 7, freeFrom: 100 }, 100), 0);
  assert.equal(zoneFee({ fee: 7, freeFrom: null }, 1000), 7);
});

test('boutique, préparation, livraison et encaissement', { timeout: 60000 }, async () => {
  const prisma = new PrismaClient();
  const [companyId, foreignCompanyId, branchId, foreignBranchId] = Array.from({ length: 4 }, randomUUID);
  const users = {};
  let app;
  try {
    for (const [company, branch] of [[companyId, branchId], [foreignCompanyId, foreignBranchId]]) {
      await prisma.company.create({ data: { id: company, name: `Commandes ${company}` } });
      await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Centre' } });
    }
    for (const [key, role, company, branch] of [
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
    const send = async (user, method, path, body) => {
      const response = await fetch(base + path, {
        method,
        headers: {
          ...(user ? { Authorization: `Bearer ${users[user]}` } : {}),
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, text, body: text ? JSON.parse(text) : undefined };
    };
    const call = async (user, method, path, body, status = method === 'POST' ? 201 : 200) => {
      const response = await send(user, method, path, body);
      assert.equal(response.status, status, `${method} ${path}: ${response.text}`);
      return response.body;
    };

    const add = (name, price, stock, extra = {}) =>
      call('manager', 'POST', '/products', {
        name, price, barcode: `${name}-${companyId}`, stock, taxRate: 19, ...extra,
      });
    const shirt = await add('Chemise', 60, 5);
    const dates = await add('Dattes', 10, 20, { unit: 'kg' });
    const service = await add('Retouche', 8, null);
    const hidden = await add('Article interne', 1, 50);

    // --- Une boutique n'ouvre qu'avec les informations dues au client.
    const slug = `essai-${companyId.slice(0, 8)}`;
    const terms = 'Paiement à la livraison. Rétractation sous dix jours ouvrables, retour à la charge du client.';
    const settings = {
      isActive: true, slug, branchId, intro: 'Bienvenue', terms, pickupEnabled: true,
      deliveryEnabled: true, minimumOrder: 5, deliveryTaxRate: 19,
    };
    const refused = await call('manager', 'PUT', '/orders/settings', settings, 400);
    assert.match(refused.message, /adresse de l’entreprise.*téléphone de l’entreprise.*zone/);
    await prisma.company.update({
      where: { id: companyId },
      data: { address: '1 rue de Marseille, Tunis', phone: '71 000 000', taxId: '1234567/A/M/000' },
    });
    await call('manager', 'PUT', '/orders/zones', {
      name: 'Grand Tunis', fee: 7, freeFrom: 200, delay: '24 à 48 heures', isActive: true,
    }, 204);
    await call('manager', 'PUT', '/orders/zones', {
      name: 'Grand Tunis', fee: 1, freeFrom: null, delay: 'x', isActive: true,
    }, 409);
    await call(null, 'GET', `/shop/${slug}`, undefined, 404);
    await call('cashier', 'PUT', '/orders/settings', settings, 403);
    await call('manager', 'PUT', '/orders/settings', { ...settings, slug: 'Été' }, 400);
    await call('manager', 'PUT', '/orders/settings', { ...settings, branchId: foreignBranchId }, 404);
    await call('manager', 'PUT', '/orders/settings', settings);
    await call('foreign', 'PUT', '/orders/settings', {
      ...settings, isActive: false, branchId: foreignBranchId,
    }, 409);

    await call('manager', 'PUT', '/orders/catalog', {
      productIds: [shirt.id, dates.id, service.id], isOnline: true,
    }, 204);
    await call('foreign', 'PUT', '/orders/catalog', { productIds: [hidden.id], isOnline: true }, 204);
    await call('foreign', 'PUT', `/orders/catalog/${shirt.id}`, { description: 'x' }, 404);
    await call('manager', 'PUT', `/orders/catalog/${shirt.id}`, { description: 'Coton' }, 204);
    const shop = await call(null, 'GET', `/shop/${slug}`);
    assert.deepEqual(shop.products.map((row) => [row.name, row.inStock]), [
      ['Chemise', true], ['Dattes', true], ['Retouche', true],
    ]);
    assert.equal(shop.phone, '71 000 000');
    assert.doesNotMatch(JSON.stringify(shop), /"stock"|averageCost|purchasePrice|barcode/);
    const zoneId = shop.zones[0].id;

    // --- Commande en ligne : prix vus, conditions acceptées, stock réellement libre.
    const order = (items, expectedTotal, extra = {}) => ({
      id: randomUUID(), name: 'Sami', phone: '20 111 222', method: 'pickup', acceptTerms: true,
      items: items.map(([product, quantity]) => ({ productId: product.id, quantity })),
      expectedTotal, ...extra,
    });
    const place = (body, status = 201) => call(null, 'POST', `/shop/${slug}/orders`, body, status);
    const toHome = { method: 'delivery', zoneId, address: '5 avenue de Carthage' };
    await place(order([[shirt, 1]], 59), 409);
    await place(order([[shirt, 1]], 60, { acceptTerms: false }), 400);
    await place(order([[shirt, 1]], 60, { phone: '123' }), 400);
    await place(order([[shirt, 1.5]], 90), 400);
    await place(order([[shirt, 6]], 360), 409);
    await place(order([[hidden, 10]], 10), 409);
    await place(order([[dates, 0.3]], 3), 400);
    await place(order([[shirt, 1]], 67, { method: 'delivery', zoneId }), 400);
    await place(order([[shirt, 1]], 60, { ...toHome, zoneId: undefined }), 400);
    const body = order([[shirt, 3], [dates, 1.25]], 199.5, toHome);
    const placed = await place(body);
    assert.equal(placed.reference, 'CMD-000001');
    assert.deepEqual([placed.status, placed.deliveryFee, placed.total], ['new', 7, 199.5]);
    assert.equal(placed.terms, terms);
    // Même envoi répété : une seule commande.
    assert.equal((await place(body)).token, placed.token);
    await place({ ...body, phone: '55 555 555' }, 409);
    // Trois chemises sont promises : il n'en reste que deux en ligne, avant même la préparation.
    const left = await place(order([[shirt, 3]], 180), 409);
    assert.match(left.message, /reste que 2/);
    // Livraison offerte à partir de 200 TND d'articles.
    const free = await place(order([[shirt, 2], [service, 10]], 200, toHome));
    assert.equal(free.deliveryFee, 0);

    // --- Suivi : l'adresse secrète suffit, et n'en montre pas trop.
    const track = `/shop/${slug}/orders/${placed.token}`;
    const tracked = await call(null, 'GET', track);
    assert.equal(tracked.canCancel, true);
    assert.equal('events' in tracked || 'customer' in tracked || 'saleId' in tracked, false);
    await call(null, 'GET', `/shop/${slug}/orders/${'0'.repeat(32)}`, undefined, 404);
    await call(null, 'GET', '/orders', undefined, 401);
    const canceled = await call(null, 'POST', `/shop/${slug}/orders/${free.token}/cancel`);
    assert.deepEqual([canceled.status, canceled.canCancel], ['cancelled', false]);

    // --- Pas plus de trois commandes sans réponse par téléphone.
    const spam = [await place(order([[service, 1]], 8)), await place(order([[service, 1]], 8))];
    await place(order([[service, 1]], 8), 429);
    for (const row of spam) await call(null, 'POST', `/shop/${slug}/orders/${row.token}/cancel`);

    // --- Acceptation : le client du fichier est retrouvé par son téléphone.
    const known = await call('manager', 'POST', '/customer-accounts', { name: 'Sami B.', phone: '+216 20 111 222' });
    const id = body.id;
    await call('foreign', 'POST', `/orders/${id}/accept`, undefined, 404);
    await call('accountant', 'POST', `/orders/${id}/accept`, undefined, 403);
    const pay = (order, code = 'cash', status = 201, extra = {}, user = 'cashier') =>
      call(user, 'POST', `/orders/${order.id}/pay`, {
        paymentCode: code, expectedTotal: order.total, ...extra,
      }, status);
    await pay({ id, total: 199.5 }, 'cash', 409);
    const accepted = await call('cashier', 'POST', `/orders/${id}/accept`);
    assert.deepEqual([accepted.status, accepted.customer.id], ['confirmed', known.id]);
    await call('cashier', 'POST', `/orders/${id}/accept`, undefined, 409);
    assert.deepEqual(await call('cashier', 'GET', '/orders/summary'), {
      new: 0, confirmed: 1, ready: 0, shipped: 0,
    });

    // --- Préparation : la marchandise quitte le rayon, le total suit les manquants.
    const levels = async (product) => {
      const rows = await prisma.stockLevel.findMany({ where: { productId: product.id } });
      const at = (warehouse) => rows.find((row) => row.warehouseId === warehouse)?.quantity ?? 0;
      const { stock } = await prisma.product.findUnique({ where: { id: product.id } });
      return [at(branchId), at(`cmd-${branchId}`), stock];
    };
    const lines = (view, quantities) => ({
      lines: view.items.map((item, index) => ({ itemId: item.id, quantity: quantities[index] })),
    });
    const prepare = (view, quantities, status = 201) =>
      call('cashier', 'POST', `/orders/${view.id}/prepare`, lines(view, quantities), status);
    await prepare(accepted, [4, 1.25], 400);
    await prepare(accepted, [0, 0], 400);
    await call('cashier', 'POST', `/orders/${id}/prepare`, { lines: [] }, 409);
    let ready = await prepare(accepted, [3, 1.25]);
    assert.deepEqual(await levels(shirt), [2, 3, 5]);
    await call('cashier', 'POST', `/orders/${id}/reopen`);
    assert.deepEqual(await levels(shirt), [5, 0, 5]);
    ready = await prepare(accepted, [2, 1.25]);
    assert.deepEqual([ready.status, ready.total], ['ready', 139.5]);
    assert.deepEqual(await levels(shirt), [3, 2, 5]);
    assert.equal((await call(null, 'GET', track)).canCancel, false);
    await call(null, 'POST', `${track}/cancel`, undefined, 409);

    // La caisse ne vend que le rayon : trois chemises, pas cinq.
    const sell = (quantity, status) =>
      call('cashier', 'POST', '/sales', {
        id: randomUUID(), customerName: 'Passage', discount: 0, createdAt: new Date().toISOString(),
        items: [{ productId: shirt.id, quantity }],
      }, status);
    await sell(4, 409);

    // Le prix promis tient, même si le catalogue change avant l'encaissement.
    await prisma.product.update({ where: { id: shirt.id }, data: { price: 75, name: 'Chemise lin' } });

    // --- Tournée.
    await call('manager', 'PUT', '/orders/drivers', { name: 'Ali', phone: '98 000 000', isActive: true }, 204);
    await call('manager', 'PUT', '/orders/vehicles', { name: 'Kangoo', registration: '200 TU 1234', isActive: true }, 204);
    await call('foreign', 'PUT', '/orders/drivers', { name: 'Autre', phone: null, isActive: true }, 204);
    const setup = await call('cashier', 'GET', '/orders/setup');
    assert.equal(setup.drivers.length, 1);
    const run = (orderIds, status = 201, extra = {}) =>
      call('cashier', 'POST', '/orders/runs', {
        id: randomUUID(), driverId: setup.drivers[0].id, vehicleId: setup.vehicles[0].id, orderIds, ...extra,
      }, status);
    const foreignDriver = await prisma.driver.findFirst({ where: { companyId: foreignCompanyId } });
    await run([id], 404, { driverId: foreignDriver.id });
    const pickup = await call('cashier', 'POST', '/orders', {
      id: randomUUID(), channel: 'phone', name: 'Leïla', phone: '55 123 456', method: 'pickup',
      items: [{ productId: dates.id, quantity: 2 }],
    });
    assert.deepEqual([pickup.status, pickup.reference], ['confirmed', 'CMD-000005']);
    assert.ok(pickup.customer.id, 'une fiche est créée pour un nouveau téléphone');
    await run([id, pickup.id], 409);
    const first = await run([id]);
    assert.deepEqual([first.reference, first.vehicle], ['TR-000001', 'Kangoo, 200 TU 1234']);
    await run([id], 409);
    await call('cashier', 'POST', `/orders/${id}/deliver`, undefined, 400);
    await call('manager', 'POST', `/orders/${id}/cancel`, { reason: 'x' }, 409);
    const back = await call('cashier', 'POST', `/orders/${id}/undelivered`, { reason: 'Absent' });
    assert.equal(back.status, 'ready');
    assert.ok((await call('cashier', 'GET', '/orders/runs'))[0].closedAt);
    await run([id]);

    // --- Encaissement au retour : une vente, un ticket, la bonne sortie de stock.
    await pay({ id, total: 199.5 }, 'cash', 409);
    await pay({ id, total: 139.5 }, 'inconnu', 400);
    // Deux postes encaissent en même temps : une seule vente.
    const both = await Promise.all([1, 2].map(() =>
      send('cashier', 'POST', `/orders/${id}/pay`, { paymentCode: 'cash', expectedTotal: 139.5 })));
    assert.ok(both.some((response) => response.status === 201));
    assert.ok(both.every((response) => [201, 409].includes(response.status)), JSON.stringify(both));
    const done = await pay({ id, total: 139.5 });
    assert.deepEqual([done.status, done.saleId, done.paidLabel], ['delivered', id, 'Espèces']);
    assert.equal(await prisma.sale.count({ where: { companyId } }), 1);
    const sale = await call('cashier', 'GET', `/sales/${id}`);
    assert.equal(sale.amount, 139.5);
    assert.equal(sale.customerId, known.id);
    assert.deepEqual(
      sale.items.map((item) => [item.productName, item.unitPrice, item.quantity]).sort(),
      [['Chemise', 60, 2], ['Dattes', 10, 1.25], ['Livraison', 7, 1]],
    );
    assert.equal(sale.fiscalTickets.length, 1);
    assert.deepEqual(await levels(shirt), [3, 0, 3]);
    assert.deepEqual(await levels(dates), [18.75, 0, 18.75]);
    const [second] = await call('accountant', 'GET', '/orders/runs');
    assert.deepEqual(
      [second.stops[0].outcome, second.stops[0].collected, !!second.closedAt],
      ['delivered', 139.5, true],
    );

    // --- Retrait au magasin : remis et encaissé en un geste.
    const waiting = await prepare(pickup, [2]);
    const taken = await pay(waiting, 'card');
    assert.deepEqual([taken.status, taken.paidLabel], ['delivered', 'Carte bancaire']);

    // --- Payée d'avance : la livraison reste à faire, et l'annuler demande un retour.
    const early = await call('cashier', 'POST', '/orders', {
      id: randomUUID(), channel: 'social', customerId: known.id, name: 'Sami', phone: '20111222',
      ...toHome, items: [{ productId: shirt.id, quantity: 1 }],
    });
    assert.equal(early.total, 82);
    const paid = await pay(await prepare(early, [1]), 'card');
    assert.deepEqual([paid.status, paid.saleId], ['ready', early.id]);
    assert.deepEqual(await levels(shirt), [2, 0, 2]);
    await call('cashier', 'POST', `/orders/${early.id}/reopen`, undefined, 409);
    await call('manager', 'POST', `/orders/${early.id}/cancel`, { reason: 'Renonce' }, 409);
    await run([early.id]);
    assert.equal((await call('cashier', 'POST', `/orders/${early.id}/deliver`)).status, 'delivered');
    // Un retour ordinaire remet l'article en rayon, frais de livraison compris dans le choix.
    await call('manager', 'POST', `/sales/${early.id}/refunds`, { reason: 'Rétractation' });
    assert.deepEqual(await levels(shirt), [3, 0, 3]);

    // --- Annulation d'une commande prête : la marchandise revient en rayon.
    const dropped = await call('cashier', 'POST', '/orders', {
      id: randomUUID(), channel: 'counter', name: 'Sami', phone: '20111222', method: 'pickup',
      items: [{ productId: shirt.id, quantity: 2 }],
    });
    await prepare(dropped, [2]);
    assert.deepEqual(await levels(shirt), [1, 2, 3]);
    await call('cashier', 'POST', `/orders/${dropped.id}/cancel`, { reason: 'x' }, 403);
    await call('manager', 'POST', `/orders/${dropped.id}/cancel`, { reason: 'Client injoignable' });
    assert.deepEqual(await levels(shirt), [3, 0, 3]);

    // --- Dernières pièces : cinq clients à la fois, trois servis, numéros sans trou.
    const burst = await Promise.all(Array.from({ length: 5 }, (_, index) =>
      send(null, 'POST', `/shop/${slug}/orders`, order([[shirt, 1]], 75, { phone: `2200000${index}` }))));
    assert.deepEqual(burst.map((response) => response.status).sort(), [201, 201, 201, 409, 409]);
    const numbers = (await prisma.customerOrder.findMany({ where: { companyId }, orderBy: { number: 'asc' } }))
      .map((row) => row.number);
    assert.deepEqual(numbers, numbers.map((_, index) => index + 1));

    // --- Boutique fermée : plus de commande, mais le suivi reste lisible.
    await call('manager', 'PUT', '/orders/settings', { ...settings, isActive: false });
    await place(order([[service, 1]], 8), 404);
    assert.equal((await call(null, 'GET', track)).status, 'delivered');

    const fiscal = await prisma.fiscalRecord.count({ where: { companyId } });
    assert.equal(fiscal, 4, 'trois ventes et un retour');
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
