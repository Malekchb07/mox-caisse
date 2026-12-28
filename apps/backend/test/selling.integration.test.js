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
const { ticketLines } = require('../dist/apps/backend/src/modules/selling/ticket-documents');
const { computeFiscalTotals } = require('../dist/apps/backend/src/modules/fiscal/fiscal.math');
const { amountInWords, numberInWords } = require('../dist/packages/types/src');
const { purgeFiscal } = require('./fiscal-test-utils');
const { checkAccounting } = require('./accounting-check');

const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';
const day = (offset = 0) =>
  new Date(Date.now() + 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const millimes = (amount) => Math.round(amount * 1000);

test('montants en toutes lettres', () => {
  for (const [value, words] of [
    [0, 'zéro'],
    [21, 'vingt et un'],
    [71, 'soixante et onze'],
    [77, 'soixante-dix-sept'],
    [80, 'quatre-vingts'],
    [81, 'quatre-vingt-un'],
    [91, 'quatre-vingt-onze'],
    [99, 'quatre-vingt-dix-neuf'],
    [100, 'cent'],
    [200, 'deux cents'],
    [201, 'deux cent un'],
    [1000, 'mille'],
    [1980, 'mille neuf cent quatre-vingts'],
    [80_000, 'quatre-vingt mille'],
    [200_300, 'deux cent mille trois cents'],
    [2_000_001, 'deux millions un'],
  ]) {
    assert.equal(numberInWords(value), words);
  }
  assert.equal(amountInWords(120.5), 'cent vingt dinars et cinq cents millimes');
  assert.equal(amountInWords(1), 'un dinar');
  assert.equal(amountInWords(0.001), 'zéro dinar et un millime');
  assert.equal(amountInWords(1_000_000), 'un million de dinars');
});

test('facture d’un ticket : lignes égales au journal fiscal, au millime', () => {
  let seed = 7;
  const random = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
  for (let round = 0; round < 500; round++) {
    const inputs = Array.from({ length: 1 + random(6) }, (_, index) => ({
      productId: index,
      name: `A${index}`,
      unitPriceTtc: random(90_000) / 1000,
      quantity: random(2) ? 1 + random(5) : (1 + random(3000)) / 1000,
      taxRate: [0, 7, 13, 19][random(4)],
    }));
    const gross = computeFiscalTotals(inputs, 0).grossTtcMillimes;
    const totals = computeFiscalTotals(inputs, random(2) ? random(gross + 1) / 1000 : 0);
    const lines = ticketLines(totals);
    const sum = (rows, key) => rows.reduce((total, row) => total + millimes(row[key]), 0);
    assert.equal(sum(lines, 'lineTotal'), totals.totalHtMillimes);
    assert.equal(sum(lines, 'vatAmount'), totals.totalTaxMillimes);
    for (const { rate, htMillimes } of totals.taxBreakdown) {
      assert.equal(sum(lines.filter((line) => line.vatRate === rate), 'lineTotal'), htMillimes);
    }
    for (const line of lines) assert.ok(line.discountRate >= 0 && line.discountRate <= 100);
  }
});

test('pièces de vente, crédit client et prix convenus', { timeout: 60000 }, async () => {
  const prisma = new PrismaClient();
  const [companyId, foreignCompanyId, branchId, secondBranchId, foreignBranchId] = Array.from(
    { length: 5 },
    randomUUID,
  );
  const users = {};
  let app;
  try {
    for (const id of [companyId, foreignCompanyId]) {
      await prisma.company.create({ data: { id, name: `Ventes ${id}` } });
    }
    for (const [id, company, name] of [
      [branchId, companyId, 'Centre'],
      [secondBranchId, companyId, 'Port'],
      [foreignBranchId, foreignCompanyId, 'Autre'],
    ]) {
      await prisma.branch.create({ data: { id, companyId: company, name } });
    }
    for (const [key, role, company, branch] of [
      ['owner', 'owner', companyId, branchId],
      ['manager', 'manager', companyId, branchId],
      ['port', 'manager', companyId, secondBranchId],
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
    const send = (user, method, path, body) =>
      fetch(base + path, {
        method,
        headers: { Authorization: `Bearer ${users[user]}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const call = async (user, method, path, body, status = method === 'POST' ? 201 : 200) => {
      const response = await send(user, method, path, body);
      const text = await response.text();
      assert.equal(response.status, status, `${method} ${path}: ${text}`);
      return text ? JSON.parse(text) : undefined;
    };

    const family = await call('manager', 'POST', '/product-families', { name: 'Textile' });
    const add = (name, price, extra = {}) =>
      call('manager', 'POST', '/products', {
        name, price, barcode: `${name}-${companyId}`, stock: 100, taxRate: 19, ...extra,
      });
    const shirt = await add('Chemise', 119, { familyId: family.id });
    const oil = await add('Huile', 10.7, { taxRate: 7 });
    const stockOf = async (id) =>
      (await prisma.stockLevel.findFirst({ where: { productId: id, warehouseId: branchId } })).quantity;

    // --- Fiche client et droits.
    const client = await call('manager', 'POST', '/customer-accounts', {
      name: 'Hôtel Sirène', phone: '71 000 111', taxId: '7654321b/a/m/000', paymentTermDays: 30,
    });
    assert.deepEqual([client.taxId, client.balance, client.creditLimit], ['7654321B/A/M/000', 0, null]);
    const account = async () =>
      (await call('manager', 'GET', '/customer-accounts')).find((row) => row.id === client.id);
    const update = (data) => call('manager', 'PUT', `/customer-accounts/${client.id}`, data);
    await call('manager', 'POST', '/customer-accounts', { name: 'X', taxId: '12' }, 400);
    await call('manager', 'POST', '/customer-accounts', { name: 'X', phone: '71 000 111' }, 409);
    await call('accountant', 'POST', '/customer-accounts', { name: 'X' }, 403);
    await call('cashier', 'GET', '/customer-accounts', undefined, 403);
    await call('foreign', 'PUT', `/customer-accounts/${client.id}`, { name: 'Volé' }, 404);

    // --- Prix convenus : article, puis famille, puis catalogue.
    const price = (body, status) =>
      call('manager', 'POST', `/customer-accounts/${client.id}/prices`, body, status);
    const catalog = async (at = day()) => {
      const rows = await call('manager', 'GET', `/customer-accounts/${client.id}/catalog?day=${at}`);
      const of = (id) => {
        const row = rows.find((candidate) => candidate.productId === id);
        return [row.unitPrice, row.discountRate, row.agreed];
      };
      return [of(shirt.id), of(oil.id)];
    };
    assert.deepEqual(await catalog(), [[100, 0, false], [10, 0, false]]);
    await price({ kind: 'discount', value: 5 });
    await price({ kind: 'discount', value: 10, familyId: family.id });
    assert.deepEqual(await catalog(), [[100, 10, true], [10, 5, true]]);
    const fixed = await price({ kind: 'price', value: 80, productId: shirt.id, endDay: day(5) });
    assert.deepEqual((await catalog())[0], [80, 0, true]);
    assert.deepEqual((await catalog(day(6)))[0], [100, 10, true]);
    await price({ kind: 'price', value: 70, productId: shirt.id, startDay: day(5) }, 409);
    await price({ kind: 'price', value: 70 }, 400);
    await price({ kind: 'discount', value: 101 }, 400);
    await call('foreign', 'DELETE', `/customer-accounts/${client.id}/prices/${fixed.id}`, undefined, 404);
    await call('manager', 'DELETE', `/customer-accounts/${client.id}/prices/${fixed.id}`, undefined, 204);

    // --- Devis → commande → livraisons → facture groupée.
    const line = (product, quantity, unitPrice, extra = {}) => ({
      productId: product.id, quantity, unitPrice, vatRate: product.taxRate, ...extra,
    });
    const from = (document, quantities) =>
      document.items.map((item, index) => ({
        sourceItemId: item.id,
        quantity: quantities?.[index] ?? item.quantity,
        unitPrice: item.unitPrice,
        discountRate: item.discountRate,
        vatRate: item.vatRate,
      }));
    const document = (type, lines, extra = {}) => ({
      id: randomUUID(), type, customerId: client.id, documentDay: day(), lines, ...extra,
    });
    const create = (body, status, user = 'manager') =>
      call(user, 'POST', '/sales-documents', body, status);

    const draft = await create(
      document('quote', [line(shirt, 10, 100, { discountRate: 10 }), line(oil, 4, 10)], { draft: true }),
    );
    assert.deepEqual([draft.reference, draft.status, draft.totalTtc], ['DV-000001', 'draft', 1113.8]);
    await create(document('order', from(draft)), 409);
    const { id: _id, type: _type, customerId: _customer, ...content } = document('quote', [
      line(shirt, 10, 100, { discountRate: 10 }),
      line(oil, 5, 10),
    ]);
    await call('manager', 'PUT', `/sales-documents/${draft.id}`, content);
    const quote = await call('manager', 'POST', `/sales-documents/${draft.id}/confirm`);
    assert.deepEqual([quote.totalHt, quote.totalVat, quote.totalTtc], [950, 174.5, 1124.5]);
    assert.deepEqual(quote.vat, [{ rate: 7, base: 50, vat: 3.5 }, { rate: 19, base: 900, vat: 171 }]);
    await call('manager', 'PUT', `/sales-documents/${draft.id}`, content, 409);
    const order = await create(document('order', from(quote)));
    await create(document('order', from(quote)), 409);
    assert.equal(await stockOf(shirt.id), 100);

    const first = await create(document('delivery', from(order, [6, 5])));
    assert.equal(await stockOf(shirt.id), 94);
    const second = await create(document('delivery', from(order, [4]).slice(0, 1)));
    assert.deepEqual([await stockOf(shirt.id), await stockOf(oil.id)], [90, 95]);
    await call('manager', 'POST', `/sales-documents/${order.id}/cancel`, undefined, 409);
    const back = await create(document('return', from(second, [1])));
    assert.deepEqual([back.reference, await stockOf(shirt.id)], ['RC-000001', 91]);
    await create(document('return', from(second, [4])), 409);

    const bill = document('invoice', [...from(first), ...from(second, [3])], { stampDuty: 1 });
    // L'entreprise et le client doivent avoir leurs mentions obligatoires.
    await create(bill, 400);
    await prisma.company.update({
      where: { id: companyId },
      data: { taxId: '1234567A/M/000', address: '1 rue de Tunis' },
    });
    await create(bill, 400);
    await update({ address: 'Hammamet' });
    const invoice = await create(bill);
    assert.deepEqual(
      [invoice.reference, invoice.totalHt, invoice.totalVat, invoice.totalTtc, invoice.open, invoice.dueDay],
      ['FC-000001', 860, 157.4, 1018.4, 1018.4, day(30)],
    );
    assert.equal(invoice.sources.length, 2);
    assert.equal(await stockOf(shirt.id), 91, 'une facture de livraisons ne sort rien de plus');
    assert.equal((await create(bill)).id, invoice.id, 'un nouvel envoi ne crée pas deux factures');
    await create({ ...bill, id: randomUUID() }, 409);
    await create({ ...bill, lines: from(first) }, 409);
    await call('manager', 'POST', `/sales-documents/${invoice.id}/cancel`, undefined, 409);
    await call('manager', 'POST', `/sales-documents/${first.id}/cancel`, undefined, 409);
    await create(document('invoice', [line(oil, 1, 10)], { documentDay: day(-1) }), 409);
    await create(document('invoice', [line(oil, 1, 10)], { documentDay: day(1) }), 400);
    await update({ name: 'Hôtel Sirène & Spa' });
    const kept = await call('accountant', 'GET', `/sales-documents/${invoice.id}`);
    assert.equal(kept.parties.customer.name, 'Hôtel Sirène', 'la facture garde ses mentions');

    // --- Numérotation continue même quand tout arrive en même temps, et refus sans trou.
    const burst = await Promise.all([
      ...Array.from({ length: 6 }, () =>
        send('manager', 'POST', '/sales-documents', document('invoice', [line(oil, 1, 10)]))),
      send('manager', 'POST', '/sales-documents', document('invoice', [line(oil, 5000, 10)])),
    ]);
    assert.deepEqual(burst.map((response) => response.status), [201, 201, 201, 201, 201, 201, 409]);
    const numbers = async () =>
      (await prisma.salesDocument.findMany({
        where: { companyId, type: 'invoice' }, orderBy: { number: 'asc' },
      })).map((row) => row.number);
    assert.deepEqual(await numbers(), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(await stockOf(oil.id), 89);

    // --- Avoir : marchandise rendue ou non, jamais plus que la facture.
    await create(document('credit_note', from(invoice, [1, 5, 9]).slice(0, 1), {
      lines: [{ ...from(invoice)[0], unitPrice: 200 }],
    }), 400);
    const credit = await create(
      document('credit_note', [{ ...from(invoice)[0], quantity: 2 }], { restock: true }),
    );
    assert.deepEqual([credit.reference, credit.totalTtc, credit.open], ['AV-000001', 214.2, 0]);
    assert.equal(await stockOf(shirt.id), 93);
    const reload = (id) => call('manager', 'GET', `/sales-documents/${id}`);
    assert.equal((await reload(invoice.id)).open, 804.2);
    await create(document('credit_note', [{ ...from(invoice)[0], quantity: 5 }]), 409);
    const gesture = await create(
      document('credit_note', [{ label: 'Geste commercial', quantity: 1, unitPrice: 20, vatRate: 19 }]),
    );
    assert.equal(gesture.open, 23.8);
    await call('manager', 'POST', `/sales-documents/${gesture.id}/settlements`, {
      documentId: invoice.id, amount: 23.8,
    });
    assert.equal((await reload(invoice.id)).open, 780.4);

    // --- Règlements : retenue, acompte, traite impayée, coffre et tiroir.
    const pay = (body, status) =>
      call('manager', 'POST', '/customer-payments', {
        id: randomUUID(), customerId: client.id, type: 'payment', day: day(), method: 'transfer',
        allocations: [], ...body,
      }, status);
    await pay({ amount: 100, withheld: 10 }, 400);
    await pay({ amount: 100, method: 'check' }, 400);
    await pay({ amount: 900, allocations: [{ documentId: invoice.id, amount: 900 }] }, 409);
    const wired = await pay({
      amount: 390, withheld: 10.4, withholdingReference: 'RS-77',
      allocations: [{ documentId: invoice.id, amount: 400.4 }],
    });
    assert.deepEqual([wired.reference, wired.unallocated], ['EN-000001', 0]);
    const bill1 = await pay({
      amount: 380, method: 'bill', bankReference: 'T-9', dueDay: day(20),
      allocations: [{ documentId: invoice.id, amount: 380 }],
    });
    assert.equal((await reload(invoice.id)).open, 0);
    let schedule = await call('accountant', 'GET', '/customer-accounts/schedule');
    assert.equal(schedule.instruments[0].dueDay, day(20));
    await call('manager', 'POST', `/customer-payments/${bill1.id}/cleared`, { day: day() });
    await call('manager', 'POST', `/customer-payments/${bill1.id}/cancel`, undefined, 409);
    await call('manager', 'POST', `/customer-payments/${bill1.id}/cleared`, { day: null });
    await call('manager', 'POST', `/customer-payments/${bill1.id}/cancel`);
    assert.equal((await reload(invoice.id)).open, 380, 'une traite impayée redevient due');
    const advance = await pay({ amount: 500, method: 'safe' });
    assert.equal(advance.unallocated, 500);
    await call('manager', 'POST', `/customer-payments/${advance.id}/settlements`, {
      documentId: invoice.id, amount: 380,
    });
    await call('manager', 'POST', `/customer-payments/${advance.id}/settlements`, {
      documentId: invoice.id, amount: 1,
    }, 409);
    assert.equal(
      (await prisma.safeMovement.findFirst({ where: { companyId, type: 'customer_payment' } })).amount,
      500,
    );
    await pay({ amount: 5, method: 'drawer' }, 409);
    await call('manager', 'POST', '/cash-register/sessions', { openingFloat: 20 });
    await pay({ amount: 5, method: 'drawer' });
    assert.equal((await call('manager', 'GET', '/cash-register/current')).expectedCash, 25);

    // --- Critère du lot : solde = pièces − encaissements, au millime, et relevé égal.
    const checkBalance = async () => {
      const where = { companyId, customerId: client.id };
      const documents = await prisma.salesDocument.findMany({ where: { ...where, status: 'validated' } });
      const payments = await prisma.customerPayment.findMany({ where: { ...where, cancelledAt: null } });
      const sign = { invoice: 1, account_sale: 1, credit_note: -1, account_refund: -1 };
      const expected =
        documents.reduce(
          (sum, row) => sum + (sign[row.type] ?? 0) *
            (millimes(row.totalAmount) + millimes(row.totalVat) + millimes(row.stampDuty) - millimes(row.paidOnTicket)), 0) -
        payments.reduce(
          (sum, row) => sum + (row.type === 'payment' ? 1 : -1) * (millimes(row.amount) + millimes(row.withheld)), 0);
      const { balance } = await account();
      assert.equal(millimes(balance), expected);
      const statement = await call('accountant', 'GET',
        `/customer-accounts/${client.id}/statement?from=${day()}&to=${day()}`);
      assert.equal(millimes(statement.closing), expected);
      // Ce qui reste ouvert, moins les acomptes et avoirs libres, redonne le solde.
      const open = (await call('manager', 'GET', `/sales-documents?customerId=${client.id}`))
        .reduce((sum, row) => sum + (sign[row.type] ?? 0) * millimes(row.open), 0);
      const free = (await call('manager', 'GET', `/customer-payments?customerId=${client.id}`))
        .reduce((sum, row) => sum + (row.type === 'payment' ? 1 : -1) * millimes(row.unallocated), 0);
      assert.equal(open - free, expected);
      return balance;
    };
    assert.equal(await checkBalance(), -60.8);

    // --- Plafond de crédit : livraison non facturée comprise.
    await update({ creditLimit: 100 });
    const big = document('delivery', [line(shirt, 2, 100)]);
    await create(big, 409);
    assert.equal(await stockOf(shirt.id), 93, 'une livraison refusée ne sort rien');
    const forced = await create({ ...big, acceptOverLimit: true });
    await create(document('delivery', [line(oil, 1, 10)]), 409);
    // Facturer ce qui est déjà livré n'augmente pas le risque.
    await create(document('invoice', from(forced)));
    await update({ creditLimit: null });

    // --- Suspension de TVA.
    await update({ vatExemptionRef: 'A-2026-55', vatExemptionUntil: day(10) });
    const exempt = await create(document('invoice', [line(oil, 1, 10, { vatRate: 0 })]));
    assert.match(exempt.parties.vatExemption, /suspension de TVA suivant attestation n° A-2026-55/);
    await update({ vatExemptionRef: '', vatExemptionUntil: '' });

    // --- Vente en compte à la caisse.
    const mode = await call('owner', 'POST', '/pos/payment-modes', { name: 'En compte', kind: 'account' });
    const sell = (payments, extra = {}, status) =>
      call('cashier', 'POST', '/sales', {
        id: randomUUID(), customerName: 'Hôtel', customerId: client.id,
        items: [{
          productId: shirt.id, quantity: 2, expectedProductName: 'Chemise',
          expectedUnitPrice: 119, expectedTaxRate: 19,
        }],
        payments, ...extra,
      }, status);
    const credit200 = [{ code: 'cash', amount: 38 }, { code: mode.code, amount: 200 }];
    await sell(credit200, { customerId: undefined }, 400);
    const before = (await account()).balance;
    const ticket = await sell(credit200);
    assert.equal(millimes((await account()).balance - before), 200_000);
    assert.equal((await call('manager', 'GET', '/cash-register/current')).expectedCash, 63);

    // --- Facture du ticket : ni dette, ni TVA, ni stock en double ; reste le timbre.
    const shirts = await stockOf(shirt.id);
    const ticketBody = {
      id: randomUUID(), saleId: ticket.id, customerId: client.id, documentDay: day(), stampDuty: 1,
    };
    const ticketInvoice = await call('manager', 'POST', '/sales-documents/from-ticket', ticketBody);
    assert.deepEqual(
      [ticketInvoice.totalHt, ticketInvoice.totalVat, ticketInvoice.totalTtc, ticketInvoice.open],
      [200, 38, 239, 1],
    );
    assert.equal((await call('manager', 'POST', '/sales-documents/from-ticket', ticketBody)).id, ticketInvoice.id);
    await call('manager', 'POST', '/sales-documents/from-ticket', { ...ticketBody, id: randomUUID() }, 409);
    await call('port', 'POST', '/sales-documents/from-ticket', { ...ticketBody, id: randomUUID() }, 409);
    assert.equal(await stockOf(shirt.id), shirts);
    await checkBalance();

    // --- Retour du ticket : la dette d'abord, et l'avoir de la facture suit.
    const refund = (body, status) =>
      call('manager', 'POST', `/sales/${ticket.id}/refunds`, { reason: 'Défaut', ...body }, status);
    const oneShirt = { lines: [{ itemId: ticket.items[0].id, quantity: 1, restock: true }] };
    await refund({ ...oneShirt, paymentCode: 'cash' }, 400);
    await refund(oneShirt);
    const all = await call('manager', 'GET', `/sales-documents?customerId=${client.id}`);
    const debt = all.find((row) => row.type === 'account_sale');
    assert.equal(debt.open, 81);
    const linked = all.find((row) => row.type === 'credit_note' && row.ticketNumber);
    assert.deepEqual([linked.totalTtc, linked.open], [119, 0]);
    await refund({});
    assert.equal((await reload(debt.id)).open, 0);
    assert.equal((await call('manager', 'GET', '/cash-register/current')).expectedCash, 25);
    await checkBalance();

    // --- Remboursement d'un avoir libre.
    const extra = await create(
      document('credit_note', [{ label: 'Remise annuelle', quantity: 1, unitPrice: 10, vatRate: 0 }]),
    );
    await pay({ type: 'refund', amount: 10, method: 'safe' }, 400);
    const refunded = await pay({
      type: 'refund', amount: 10, method: 'safe', allocations: [{ documentId: extra.id, amount: 10 }],
    });
    assert.equal(refunded.reference, 'RE-000001');
    await checkBalance();

    // --- TVA facturée : les tickets facturés restent au journal de caisse.
    const vat = await call('accountant', 'GET', `/sales-documents/vat?from=${day()}&to=${day()}`);
    assert.equal(vat.fromTickets, 3);
    const at19 = vat.rows.find((row) => row.rate === 19);
    assert.deepEqual([at19.invoicesBase, at19.creditsBase, at19.netVat], [1010, 200, 153.9]);
    assert.equal(vat.stampDuty, 2);
    const chain = await call('owner', 'POST', '/fiscal/verify');
    assert.equal(chain.anomalies.length, 0);

    // --- Export comptable : tickets, factures, avoirs et règlements retombent sur les soldes.
    const books = await checkAccounting(call, prisma, companyId, 'accountant');
    assert.ok(books.totals['4111'] !== undefined);
    assert.equal(books.totals['4371'], -2000);

    // --- Cloisonnement et suppression.
    assert.equal((await call('port', 'GET', '/sales-documents')).length, 0);
    assert.ok((await call('accountant', 'GET', '/sales-documents')).length > 10);
    await call('port', 'GET', `/sales-documents/${invoice.id}`, undefined, 404);
    await create(document('invoice', [line(oil, 1, 10)]), 403, 'accountant');
    await create(document('invoice', [line(oil, 1, 10)]), 404, 'foreign');
    await call('owner', 'DELETE', `/customers/${client.id}`, undefined, 409);
    const till = (await call('cashier', 'GET', '/customers')).find((row) => row.id === client.id);
    assert.equal(till.balance, (await account()).balance);
    await update({ isActive: false });
    assert.ok(!(await call('cashier', 'GET', '/customers')).some((row) => row.id === client.id));
    await create(document('invoice', [line(oil, 1, 10)]), 400);
    const all2 = await numbers();
    assert.deepEqual(all2, all2.map((_, index) => index + 1), 'aucun trou dans les factures');
  } finally {
    if (app) await app.close();
    const companies = [companyId, foreignCompanyId];
    const where = { companyId: { in: companies } };
    await purgeFiscal(prisma, companies);
    await prisma.customerPayment.deleteMany({ where });
    await prisma.salesDocument.deleteMany({ where });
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
