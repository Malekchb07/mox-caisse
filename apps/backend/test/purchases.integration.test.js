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
const { PurchasesService } = require('../dist/apps/backend/src/modules/procurement/purchases.service');
const {
  vatGroups,
  withholdingOnAdvance,
  withholdingOnInvoice,
} = require('../dist/apps/backend/src/modules/procurement/withholding.math');
const { undoMovement } = require('../dist/apps/backend/src/modules/reports/stock-report.service');
const { purchaseAmounts } = require('../dist/packages/types/src');
const { purgeFiscal } = require('./fiscal-test-utils');
const { checkAccounting } = require('./accounting-check');

const prisma = new PrismaClient();
const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';
const day = (offset = 0) =>
  new Date(Date.now() + 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const millimes = (amount) => Math.round(amount * 1000);

test('montants d’achat : TVA par taux, FODEC, remise, au millime', () => {
  const totals = purchaseAmounts(
    [
      { quantity: 3, unitCost: 1.115, vatRate: 19 },
      { quantity: 3, unitCost: 1.115, vatRate: 19 },
      { quantity: 0.35, unitCost: 12.5, vatRate: 7, discountRate: 10 },
      { quantity: 2, unitCost: 50, vatRate: 19, fodec: true },
    ],
    { stampMillimes: 1000 },
  );
  assert.deepEqual(totals.vat, [
    { rate: 7, baseMillimes: 3938, vatMillimes: 276 },
    { rate: 19, baseMillimes: 107_690, vatMillimes: 20_461 },
  ]);
  assert.equal(totals.fodecMillimes, 1000);
  assert.equal(
    totals.lines.reduce((sum, line) => sum + line.vatMillimes, 0),
    totals.vatMillimes,
  );
  assert.equal(totals.totalMillimes, 3938 + 276 + 107_690 + 20_461 + 1000);
});

test('retenue : des acomptes successifs redonnent exactement la facture', () => {
  const groups = vatGroups([
    { vatRate: 19, lineTotal: 1333.333, fodecAmount: 0, vatAmount: 253.333 },
    { vatRate: 7, lineTotal: 77.777, fodecAmount: 0, vatAmount: 5.444 },
  ]);
  const total = 1_669_887 + 1000;
  const sums = { ht: 0, ttc: 0 };
  let before = 0;
  for (const step of [333_333, 1, 777_777, total]) {
    const after = Math.min(total, before + step);
    for (const line of withholdingOnInvoice(groups, total, before, after, 1.5)) {
      sums.ht += line.htMillimes;
      sums.ttc += line.ttcMillimes;
      assert.equal(line.htMillimes + line.vatMillimes, line.ttcMillimes);
      assert.equal(line.withheldMillimes, Math.round(line.ttcMillimes * 0.015));
    }
    before = after;
  }
  assert.deepEqual(sums, { ht: 1_411_110, ttc: 1_669_887 });
  assert.deepEqual(withholdingOnAdvance(1_190_000, 19, 1), {
    vatRate: 19,
    htMillimes: 1_000_000,
    vatMillimes: 190_000,
    ttcMillimes: 1_190_000,
    withheldMillimes: 11_900,
  });
});

test('achats, règlements, retenue et TEJ', { timeout: 60000 }, async () => {
  const companyId = randomUUID();
  const foreignCompanyId = randomUUID();
  const branchId = randomUUID();
  const secondBranchId = randomUUID();
  const foreignBranchId = randomUUID();
  const users = {};
  let app;
  try {
    for (const [id, taxId] of [[companyId, '1234567A/M/000'], [foreignCompanyId, null]]) {
      await prisma.company.create({ data: { id, name: `Achats ${id}`, taxId } });
    }
    await prisma.branch.create({ data: { id: branchId, companyId, name: 'Centre' } });
    await prisma.branch.create({ data: { id: secondBranchId, companyId, name: 'Port' } });
    await prisma.branch.create({
      data: { id: foreignBranchId, companyId: foreignCompanyId, name: 'Autre' },
    });
    for (const [key, role, company, branch] of [
      ['owner', 'owner', companyId, branchId],
      ['manager', 'manager', companyId, branchId],
      ['port', 'manager', companyId, secondBranchId],
      ['accountant', 'accountant', companyId, branchId],
      ['cashier', 'cashier', companyId, branchId],
      ['foreign', 'owner', foreignCompanyId, foreignBranchId],
    ]) {
      const id = randomUUID();
      await prisma.user.create({
        data: {
          id,
          companyId: company,
          defaultBranchId: branch,
          email: `${id}@example.invalid`,
          password: 'unused',
          firstName: key,
        },
      });
      users[key] = jwt.sign(
        { id, email: `${id}@example.invalid`, companyId: company, branchId: branch, roles: [role], permissions: [] },
        jwtSecret,
        { expiresIn: '5m' },
      );
    }
    const makeProduct = (name, data = {}) =>
      prisma.product.create({
        data: { companyId, name, price: 20, barcode: `${name}-${companyId}`, stock: 0, ...data },
      });
    const shirt = await makeProduct('Chemise');
    const cheese = await makeProduct('Fromage', { unit: 'kg', taxRate: 7 });

    // Achats de l'ancienne version, repris au démarrage.
    const legacySupplier = await prisma.supplier.create({ data: { companyId, name: 'Ancien' } });
    const legacyUser = (await prisma.user.findFirstOrThrow({ where: { companyId, firstName: 'manager' } })).id;
    const legacy = (status, receivedAt) =>
      prisma.purchase.create({
        data: {
          companyId, branchId, supplierId: legacySupplier.id, createdById: legacyUser,
          status, receivedAt, totalAmount: 21,
          items: { create: { productId: shirt.id, productName: 'Chemise', quantity: 2, unitCost: 10.5, lineTotal: 21 } },
        },
      });
    const legacyReceipt = await legacy('received', new Date('2026-03-31T23:30:00Z'));
    const legacyDraft = await legacy('draft', null);

    app = await NestFactory.create(AppModule, { logger: false });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const call = async (user, method, path, body, status = method === 'POST' ? 201 : 200) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${users[user]}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      assert.equal(response.status, status, `${method} ${path} : ${text}`);
      return text ? JSON.parse(text) : null;
    };
    const stockOf = async (id) => {
      const { stock, averageCost, purchasePrice } = await prisma.product.findUniqueOrThrow({ where: { id } });
      return [stock, averageCost, purchasePrice];
    };
    const balance = async (id) =>
      (await call('manager', 'GET', '/suppliers')).find((row) => row.id === id).balance;

    // --- Reprise des anciens achats, sans effet la seconde fois.
    await app.get(PurchasesService).onModuleInit();
    const receipt0 = await call('manager', 'GET', `/purchases/${legacyReceipt.id}`);
    assert.deepEqual(
      [receipt0.type, receipt0.status, receipt0.reference, receipt0.documentDay, receipt0.next],
      ['receipt', 'validated', 'BR-000001', '2026-04-01', ['invoice', 'return']],
    );
    assert.equal(receipt0.items[0].vatRate, null);
    const draft0 = await call('manager', 'GET', `/purchases/${legacyDraft.id}`);
    assert.deepEqual([draft0.type, draft0.status, draft0.reference], ['order', 'draft', 'CF-000001']);
    await call('manager', 'POST', `/purchases/${legacyDraft.id}/cancel`);
    assert.deepEqual(await stockOf(shirt.id), [0, 10.5, 10.5]);
    await prisma.product.update({
      where: { id: shirt.id },
      data: { averageCost: null, purchasePrice: null },
    });

    // --- Fournisseur et droits.
    const details = {
      name: 'Textile du Sahel',
      taxId: '7654321y/a/m/000',
      personType: 'PM',
      email: 'contact@textile.example',
      phone: '73000000',
      address: 'Sousse & Monastir <zone>',
      withholdingCode: 'RS7_000001',
      paymentTermDays: 30,
    };
    await call('cashier', 'POST', '/suppliers', details, 403);
    await call('accountant', 'POST', '/suppliers', details, 403);
    await call('manager', 'POST', '/suppliers', { ...details, taxId: '12A' }, 400);
    const supplier = await call('manager', 'POST', '/suppliers', details);
    await call('manager', 'POST', '/suppliers', details, 409);
    await call('foreign', 'PUT', `/suppliers/${supplier.id}`, { name: 'X' }, 404);
    const cleared = await call('manager', 'PUT', `/suppliers/${supplier.id}`, { phone: '' });
    assert.deepEqual([cleared.phone, cleared.address], [null, details.address]);

    const doc = (type, lines, extra = {}) => ({
      id: randomUUID(),
      type,
      supplierId: supplier.id,
      documentDay: day(),
      lines,
      ...extra,
    });
    const line = (productId, quantity, unitCost, extra = {}) => ({
      productId, quantity, unitCost, vatRate: 19, ...extra,
    });
    const from = (item, quantity, extra = {}) => ({
      sourceItemId: item.id, quantity, unitCost: item.unitCost, vatRate: item.vatRate ?? 19, ...extra,
    });

    // --- Commande : brouillon modifiable, puis réception en deux fois.
    const orderBody = doc('order', [line(shirt.id, 5, 10)], { draft: true });
    const order0 = await call('manager', 'POST', '/purchases', orderBody);
    assert.deepEqual(order0.next, []);
    const { id: orderId, type: _type, supplierId: _supplier, draft: _draft, ...content } = orderBody;
    await call('manager', 'PUT', `/purchases/${orderId}`, {
      ...content,
      lines: [
        line(shirt.id, 100, 10),
        line(cheese.id, 2.5, 20, { vatRate: 7 }),
        { label: 'Transport', quantity: 1, unitCost: 30, vatRate: 19 },
      ],
    });
    await call('port', 'GET', `/purchases/${orderId}`, undefined, 404);
    await call('foreign', 'GET', `/purchases/${orderId}`, undefined, 404);
    const order = await call('manager', 'POST', `/purchases/${orderId}/confirm`);
    assert.deepEqual(order.next, ['receipt', 'invoice']);
    await call('manager', 'PUT', `/purchases/${orderId}`, content, 409);
    const [orderShirt, orderCheese, orderTransport] = order.items;
    assert.equal(orderTransport.remaining.receipt, undefined);

    const receiptBody = doc('receipt', [from(orderShirt, 60), from(orderCheese, 2.5)], {
      supplierReference: 'BL-77',
    });
    const receiptA = await call('manager', 'POST', '/purchases', receiptBody);
    // Le même envoi répété ne compte qu'une fois.
    assert.equal((await call('manager', 'POST', '/purchases', receiptBody)).reference, receiptA.reference);
    assert.deepEqual(await stockOf(shirt.id), [60, 10, 10]);
    assert.deepEqual(await stockOf(cheese.id), [2.5, 20, 20]);
    const receiptB = await call('manager', 'POST', '/purchases', doc('receipt', [from(orderShirt, 45)]));
    assert.equal((await stockOf(shirt.id))[0], 105);
    const orderNow = await call('manager', 'GET', `/purchases/${orderId}`);
    assert.deepEqual(orderNow.items.map((item) => item.remaining), [
      { receipt: 0, invoice: 0 }, { receipt: 0, invoice: 0 }, { invoice: 1 },
    ]);
    assert.deepEqual(orderNow.next, ['invoice']);
    assert.deepEqual(orderNow.derived.map((link) => link.reference), [receiptA.reference, receiptB.reference]);
    await call('manager', 'POST', `/purchases/${orderId}/cancel`, undefined, 409);
    await call('manager', 'POST', '/purchases', doc('receipt', [line(cheese.id, 1, 1)], { stampDuty: 1 }), 400);
    await call('manager', 'POST', '/purchases', doc('receipt', [line(shirt.id, 1.5, 1)]), 400);
    await call('manager', 'POST', '/purchases', doc('receipt', [line(shirt.id, 1, 1)], { documentDay: day(1) }), 400);
    await call('manager', 'POST', '/purchases', doc('receipt', [line(shirt.id, 1, 1)], { warehouseId: secondBranchId }), 403);

    // --- Retour avant facture : il réduit ce qui reste à facturer, sans avoir.
    const [receivedShirt, receivedCheese] = receiptA.items;
    const early = await call('manager', 'POST', '/purchases', doc('return', [from(receivedShirt, 5)]));
    assert.equal((await stockOf(shirt.id))[0], 100);
    assert.deepEqual(early.next, []);

    // --- Une facture pour deux réceptions, le transport de la commande et le timbre.
    const invoiceBody = doc(
      'invoice',
      [
        from(receivedShirt, 55),
        from(receivedCheese, 2.5),
        from(receiptB.items[0], 45),
        from(orderTransport, 1),
      ],
      { supplierReference: 'F-2026-01', stampDuty: 1, rounding: 0.001 },
    );
    await call('manager', 'POST', '/purchases', { ...invoiceBody, supplierReference: null }, 400);
    await call('manager', 'POST', '/purchases', {
      ...invoiceBody, lines: [from(receivedShirt, 56)],
    }, 409);
    const invoice = await call('manager', 'POST', '/purchases', invoiceBody);
    // HT 1000 + 50 + 30 ; TVA 1030 à 19 % et 50 à 7 %.
    assert.deepEqual(
      [invoice.totalHt, invoice.totalVat, invoice.totalTtc, invoice.open, invoice.dueDay],
      [1080, 199.2, 1280.201, 1280.201, day(30)],
    );
    assert.equal(invoice.sources.length, 3);
    assert.equal((await stockOf(shirt.id))[0], 100);
    await call('manager', 'POST', '/purchases', { ...invoiceBody, id: randomUUID(), lines: [line(shirt.id, 1, 1)] }, 409);
    // Deux retours simultanés du même reste : une seule passe.
    const direct = await call('manager', 'POST', '/purchases', doc(
      'invoice', [line(shirt.id, 100, 12)], { supplierReference: 'F-2026-02', dueDay: day() },
    ));
    assert.deepEqual(await stockOf(shirt.id), [200, 11, 12]);
    assert.deepEqual(direct.next, ['return']);
    const statuses = await Promise.all(
      [1, 2].map(async () =>
        (await fetch(`${base}/purchases`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${users.manager}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(doc('return', [from(direct.items[0], 60)])),
        })).status),
    );
    assert.deepEqual(statuses.sort(), [201, 409]);
    const returned = (await call('manager', 'GET', '/purchases?type=return'))[0];
    assert.equal(returned.status, 'validated');
    assert.deepEqual(returned.next, ['credit_note']);

    // --- Avoir tiré du retour, imputé sur une autre facture.
    const credit = await call('manager', 'POST', '/purchases', doc(
      'credit_note', [from(returned.items[0], 60)], { supplierReference: 'AV-1' },
    ));
    assert.equal(credit.totalTtc, 856.8);
    await call('manager', 'POST', `/purchases/${returned.id}/cancel`, undefined, 409);
    assert.equal(await balance(supplier.id), 1280.201 + 1428 - 856.8);
    await call('manager', 'POST', `/purchases/${credit.id}/settlements`, { documentId: direct.id, amount: 900 }, 409);
    const usedCredit = await call('manager', 'POST', `/purchases/${credit.id}/settlements`, {
      documentId: direct.id, amount: 800,
    });
    assert.equal(usedCredit.open, 56.8);
    await call('manager', 'POST', `/purchases/${direct.id}/cancel`, undefined, 409);

    // --- Retenue : désactivée, puis réglée par le propriétaire.
    const payment = (gross, allocations, extra = {}) => ({
      id: randomUUID(), supplierId: supplier.id, type: 'payment', gross, day: day(),
      method: 'transfer', allocations, ...extra,
    });
    const { id: _id, method: _method, ...previewBody } = payment(628, [{ documentId: direct.id, amount: 628 }]);
    let preview = await call('manager', 'POST', '/supplier-payments/preview', previewBody, 200);
    assert.equal(preview.withheld, 0);
    const settings = await call('owner', 'GET', '/withholding/settings');
    assert.deepEqual([settings.enabled, settings.operations[0].rate], [false, 1.5]);
    const settingsBody = (rate) => ({
      enabled: true,
      personType: 'PM',
      operations: settings.operations.map((operation) => ({
        code: operation.code,
        rate: operation.code === 'RS7_000001' ? rate : operation.rate,
        threshold: operation.threshold,
      })),
    });
    await call('manager', 'PUT', '/withholding/settings', settingsBody(1), 403);
    await call('owner', 'PUT', '/withholding/settings', settingsBody(1));
    preview = await call('manager', 'POST', '/supplier-payments/preview', previewBody, 200);
    // Reste d'une facture de 1428 TTC : la retenue porte sur la part réglée.
    assert.deepEqual([preview.withheld, preview.net, preview.withholding.rate], [6.28, 621.72, 1]);

    // --- Règlement de deux factures avec retenue, depuis la caisse centrale.
    await call('manager', 'POST', '/cash-register/safe/movements', { type: 'contribution', amount: 1000, note: 'Apport' });
    const both = [
      { documentId: direct.id, amount: 628 },
      { documentId: invoice.id, amount: 1280.201 },
    ];
    await call('manager', 'POST', '/supplier-payments', payment(1908.201, both, { method: 'safe' }), 409);
    await call('manager', 'POST', '/supplier-payments', payment(100, both), 400);
    await call('manager', 'POST', '/supplier-payments', payment(10, [], { method: 'check' }), 400);
    await call('manager', 'POST', '/supplier-payments', payment(700, [both[0]], { expectedNet: 700 }), 409);
    const partial = payment(700, [{ documentId: invoice.id, amount: 700 }], { method: 'safe' });
    const paid = await call('manager', 'POST', '/supplier-payments', partial);
    assert.equal((await call('manager', 'POST', '/supplier-payments', partial)).reference, paid.reference);
    const safe = await call('manager', 'GET', '/cash-register/safe');
    assert.equal(millimes(safe.balance), 1_000_000 - millimes(paid.amount));
    assert.equal(safe.movements[0].type, 'supplier_payment');
    assert.equal(paid.certificate.reference, `0001/${day().slice(0, 4)}`);
    const rest = await call('manager', 'POST', '/supplier-payments', payment(
      1408.201, [both[0], { documentId: invoice.id, amount: 580.201 }],
      { method: 'check', bankReference: 'CH-1', dueDay: day(10) },
    ));
    assert.equal(rest.unallocated, 200);
    const certificates = await call('accountant', 'GET', `/withholding/certificates?from=${day()}&to=${day()}`);
    assert.equal(certificates.length, 2);
    const onInvoice = certificates.flatMap((row) => row.lines).filter((row) => row.documentId === invoice.id);
    assert.equal(onInvoice.reduce((sum, row) => sum + row.htMillimes, 0), 1_080_000);
    assert.equal(onInvoice.reduce((sum, row) => sum + row.ttcMillimes, 0), 1_279_200);
    const paidInvoice = await call('manager', 'GET', `/purchases/${invoice.id}`);
    assert.deepEqual([paidInvoice.open, paidInvoice.settled], [0, 1280.201]);

    // --- Solde = pièces − règlements ; relevé et échéancier disent la même chose.
    const expected = 1_280_201 + 1_428_000 - 856_800 - 700_000 - 1_408_201;
    assert.equal(millimes(await balance(supplier.id)), expected);
    const statement = await call('accountant', 'GET', `/suppliers/${supplier.id}/statement?from=${day(-30)}&to=${day()}`);
    assert.equal(millimes(statement.closing), expected);
    assert.equal(statement.entries.at(-1).balance, statement.closing);
    let schedule = await call('accountant', 'GET', '/suppliers/schedule');
    assert.deepEqual([schedule.invoices.length, schedule.instruments.length], [0, 1]);
    assert.equal(schedule.totals.instruments, rest.amount);
    await call('manager', 'POST', `/supplier-payments/${rest.id}/cleared`, { day: day() });
    await call('manager', 'POST', `/supplier-payments/${rest.id}/cancel`, undefined, 409);
    await call('manager', 'POST', `/supplier-payments/${rest.id}/cleared`, { day: null });

    // --- Avance imputée ensuite, remboursement d'avoir, et imputation défaite.
    const small = await call('manager', 'POST', '/purchases', doc(
      'invoice', [{ label: 'Retouches', quantity: 1, unitCost: 150, vatRate: 0 }],
      { supplierReference: 'F-3', documentDay: day(-40), dueDay: day(-10) },
    ));
    schedule = await call('manager', 'GET', '/suppliers/schedule');
    assert.deepEqual([schedule.totals.overdue, schedule.invoices[0].daysLate], [150, 10]);
    await call('manager', 'POST', `/supplier-payments/${rest.id}/settlements`, { documentId: small.id, amount: 150.001 }, 409);
    const allocated = await call('manager', 'POST', `/supplier-payments/${rest.id}/settlements`, { documentId: small.id, amount: 100 });
    assert.equal(allocated.unallocated, 100);
    await call('manager', 'POST', `/supplier-settlements/${allocated.settlements[0].id}/cancel`, undefined, 409);
    const refund = await call('manager', 'POST', '/supplier-payments', payment(
      56.8, [{ documentId: credit.id, amount: 56.8 }], { type: 'refund', method: 'safe' },
    ));
    assert.deepEqual([refund.reference, refund.withheld], ['RB-000001', 0]);
    assert.equal((await call('manager', 'GET', `/purchases/${credit.id}`)).open, 0);
    const [linked] = (await call('manager', 'GET', `/purchases/${direct.id}/settlements`)).filter((row) => row.canCancel);
    await call('foreign', 'POST', `/supplier-settlements/${linked.id}/cancel`, undefined, 404);
    await call('manager', 'POST', `/supplier-settlements/${linked.id}/cancel`, undefined, 204);
    assert.equal((await call('manager', 'GET', `/purchases/${direct.id}`)).open, 800);

    // --- TEJ : informations manquantes, dépôt initial, puis rectificatif.
    const [year, month] = day().split('-').map(Number);
    const tejPath = `/withholding/tej?year=${year}&month=${month}`;
    await call('manager', 'GET', tejPath, undefined, 403);
    let tej = await call('accountant', 'GET', tejPath);
    assert.equal(tej.xml, null);
    assert.match(tej.problems.join(), /téléphone/);
    await call('manager', 'PUT', `/suppliers/${supplier.id}`, { phone: '73000000' });
    tej = await call('accountant', 'GET', tejPath);
    assert.deepEqual([tej.act, tej.added, tej.cancelled, tej.problems], [0, 2, 0, []]);
    assert.equal(tej.fileName, `1234567A-${day().slice(0, 7)}-0.xml`);
    // Ordre des balises du cahier des charges de l'administration.
    const tags = (xml) => [...xml.matchAll(/<([A-Za-z_]+)/g)].map((match) => match[1]);
    const certificateTags = tags(tej.xml.split('<Certificat>')[1]);
    assert.deepEqual(tags(tej.xml).slice(0, 9), [
      'DeclarationsRS', 'Declarant', 'TypeIdentifiant', 'Identifiant', 'CategorieContribuable',
      'ReferenceDeclaration', 'ActeDepot', 'AnneeDepot', 'MoisDepot',
    ]);
    assert.deepEqual(certificateTags.slice(0, 15), [
      'Beneficiaire', 'IdTaxpayer', 'MatriculeFiscal', 'TypeIdentifiant', 'Identifiant',
      'CategorieContribuable', 'Resident', 'NometprenonOuRaisonsociale', 'Adresse', 'InfosContact',
      'AdresseMail', 'NumTel', 'DatePayement', 'Ref_certif_chez_declarant', 'ListeOperations',
    ]);
    assert.deepEqual(certificateTags.slice(15, 26), [
      'Operation', 'AnneeFacturation', 'CNPC', 'P_Charge', 'MontantHT', 'TauxRS', 'TauxTVA',
      'MontantTVA', 'MontantTTC', 'MontantRS', 'MontantNetServi',
    ]);
    assert.deepEqual(certificateTags.slice(-5), [
      'TotalPayement', 'TotalMontantHT', 'TotalMontantTVA', 'TotalMontantRS', 'TotalMontantNetServi',
    ]);
    assert.match(tej.xml, /<Identifiant>7654321Y<\/Identifiant>/);
    assert.match(tej.xml, /<Adresse>Sousse &amp; Monastir &lt;zone&gt;<\/Adresse>/);
    assert.match(tej.xml, /<Operation IdTypeOperation="RS7_000001">/);
    for (const block of tej.xml.split('<Certificat>').slice(1)) {
      const values = (tag) => [...block.matchAll(new RegExp(`<${tag}>(\\d+)</${tag}>`, 'g'))].map((match) => Number(match[1]));
      const sum = (tag) => values(tag).reduce((total, value) => total + value, 0);
      assert.equal(values('TotalMontantHT')[0], sum('MontantHT'));
      assert.equal(values('TotalMontantRS')[0], sum('MontantRS'));
      assert.equal(sum('MontantHT') + sum('MontantTVA'), sum('MontantTTC'));
      assert.equal(values('TotalMontantNetServi')[0], sum('MontantTTC') - sum('MontantRS'));
    }
    await call('accountant', 'POST', '/withholding/tej/deposits', { year, month, fingerprint: 'autre' }, 409);
    tej = await call('accountant', 'POST', '/withholding/tej/deposits', { year, month, fingerprint: tej.fingerprint });
    assert.deepEqual([tej.act, tej.added, tej.xml, tej.deposits.length], [1, 0, null, 1]);
    const file = await call('owner', 'GET', `/withholding/tej/deposits/${tej.deposits[0].id}`);
    assert.match(file.xml, /DeclarationsRS/);
    await call('foreign', 'GET', `/withholding/tej/deposits/${tej.deposits[0].id}`, undefined, 400);

    // --- Annulation d'un règlement en espèces : la caisse et la facture reviennent.
    const before = (await call('manager', 'GET', '/cash-register/safe')).balance;
    await call('manager', 'POST', `/supplier-payments/${paid.id}/cancel`);
    await call('manager', 'POST', `/supplier-payments/${paid.id}/cancel`);
    assert.equal(
      millimes((await call('manager', 'GET', '/cash-register/safe')).balance),
      millimes(before) + millimes(paid.amount),
    );
    assert.equal((await call('manager', 'GET', `/purchases/${invoice.id}`)).open, 700);
    tej = await call('accountant', 'GET', tejPath);
    assert.deepEqual([tej.act, tej.added, tej.cancelled], [1, 0, 1]);
    assert.match(tej.xml, /<AnnulerCertificats>\s*<Certificat>\s*<Ref_certif_chez_declarant>0001\//);
    assert.doesNotMatch(tej.xml, /AjouterCertificats/);

    // --- Annulation d'une réception : stock et coût moyen d'avant.
    const cost = await stockOf(cheese.id);
    const mistake = await call('manager', 'POST', '/purchases', doc('receipt', [line(cheese.id, 2.5, 200)]));
    assert.equal((await stockOf(cheese.id))[1], 110);
    await call('manager', 'POST', `/purchases/${mistake.id}/cancel`);
    assert.deepEqual((await stockOf(cheese.id)).slice(0, 2), cost.slice(0, 2));
    // Le stock à une date passée se retrouve en remontant l'annulation puis la réception.
    const undone = await prisma.stockMovement.findMany({
      where: { purchaseId: mistake.id },
      orderBy: { createdAt: 'desc' },
    });
    const steps = undone.map(((state) => (movement) => (state = undoMovement(state, movement)))({
      total: 2.5, cost: cost[1],
    }));
    assert.deepEqual(steps, [{ total: 5, cost: 110 }, { total: 2.5, cost: cost[1] }]);

    // --- Dépenses et espèces du tiroir.
    const expense = (amount, method, extra = {}) => ({
      id: randomUUID(), day: day(), category: 'Transport', label: 'Taxi', amount, method, ...extra,
    });
    await call('manager', 'POST', '/expenses', expense(5, 'drawer'), 409);
    await call('manager', 'POST', '/cash-register/sessions', { openingFloat: 20 });
    await call('manager', 'POST', '/expenses', expense(25, 'drawer'), 409);
    const taxi = await call('manager', 'POST', '/expenses', expense(11.9, 'drawer', { vatRate: 19 }));
    assert.deepEqual([taxi.reference, taxi.vatAmount], ['DP-000001', 1.9]);
    assert.equal((await call('manager', 'GET', '/cash-register/current')).expectedCash, 8.1);

    // --- TVA des achats de la période.
    const vat = await call('accountant', 'GET', `/purchases/vat?from=${day()}&to=${day()}`);
    const at19 = vat.rows.find((row) => row.rate === 19);
    assert.deepEqual(
      [at19.invoicesBase, at19.creditsBase, at19.expensesBase, at19.netBase],
      [2230, 720, 10, 1520],
    );
    assert.equal(vat.totalVat, 292.3);
    await call('manager', 'POST', `/expenses/${taxi.id}/cancel`);
    assert.equal((await call('manager', 'GET', '/cash-register/current')).expectedCash, 20);
    assert.equal((await call('foreign', 'GET', '/purchases')).length, 0);

    // --- Export comptable : factures, avoirs et règlements retombent sur les dettes.
    const books = await checkAccounting(call, prisma, companyId, 'accountant');
    const owed = (await call('manager', 'GET', '/suppliers'))
      .reduce((sum, row) => sum + millimes(row.balance), 0);
    assert.equal(books.totals['4011'], -owed);
    assert.notEqual(owed, 0);
  } finally {
    if (app) await app.close();
    const companies = [companyId, foreignCompanyId];
    const where = { companyId: { in: companies } };
    await purgeFiscal(prisma, companies);
    await prisma.supplierPayment.deleteMany({ where });
    await prisma.stockMovement.deleteMany({ where });
    await prisma.purchase.deleteMany({ where });
    await prisma.supplier.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.cashRegisterSession.deleteMany({ where });
    await prisma.cashRegister.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.branch.deleteMany({ where });
    await prisma.company.deleteMany({ where: { id: { in: companies } } });
    await prisma.$disconnect();
  }
});
