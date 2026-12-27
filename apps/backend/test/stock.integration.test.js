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
const { StockService } = require('../dist/apps/backend/src/modules/stock/stock.service');
const { purgeFiscal } = require('./fiscal-test-utils');

const prisma = new PrismaClient();
const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';

test(
  'stock by warehouse: families, weight, costs, documents, counts, CSV and tenant isolation',
  { timeout: 60000 },
  async () => {
    const companyId = randomUUID();
    const otherCompanyId = randomUUID();
    const branchId = randomUUID();
    const annexId = randomUUID();
    const userId = randomUUID();
    const app = await NestFactory.create(AppModule, { logger: false });
    let serverStarted = false;

    const token = (role, branch = branchId, company = companyId) =>
      jwt.sign(
        {
          id: userId,
          email: 'stock@example.invalid',
          companyId: company,
          branchId: branch,
          roles: [role],
          permissions: [],
        },
        jwtSecret,
        { expiresIn: '5m' },
      );

    try {
      await prisma.company.create({ data: { id: companyId, name: `Stock ${companyId}` } });
      await prisma.company.create({ data: { id: otherCompanyId, name: `Autre ${companyId}` } });
      await prisma.branch.create({ data: { id: branchId, companyId, name: 'Centre' } });
      await prisma.branch.create({ data: { id: annexId, companyId, name: 'Annexe' } });
      await prisma.user.create({
        data: { id: userId, companyId, email: `stock-${userId}@example.invalid`, password: 'x', firstName: 'Amel' },
      });
      // Article d'une base antérieure aux dépôts et aux familles.
      const legacy = await prisma.product.create({
        data: { companyId, name: 'Ancien', price: 5, barcode: 'L1', category: ' Épicerie ', stock: 10 },
      });

      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
      );
      await app.listen(0, '127.0.0.1');
      serverStarted = true;
      const baseUrl = `http://127.0.0.1:${app.getHttpServer().address().port}`;
      const call = async (role, method, path, body, status = method === 'POST' ? 201 : 200, branch, company) => {
        const response = await fetch(`${baseUrl}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token(role, branch, company)}`,
            ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
        });
        const text = await response.text();
        assert.equal(response.status, status, `${method} ${path}: ${text}`);
        try {
          return JSON.parse(text);
        } catch {
          return text;
        }
      };
      const products = (role = 'manager', branch) => call(role, 'GET', '/products', undefined, 200, branch);
      const product = async (id, role, branch) =>
        (await products(role, branch)).find((item) => item.id === id);
      /** Le total de l'article doit toujours égaler la somme des dépôts. */
      const assertConsistent = async () => {
        for (const item of await prisma.product.findMany({
          where: { companyId, stock: { not: null } },
          include: { stockLevels: true },
        })) {
          const sum = item.stockLevels.reduce((total, level) => total + level.quantity, 0);
          assert.equal(Math.round(sum * 1000) / 1000, item.stock, item.name);
        }
      };

      // Reprise de l'existant au démarrage, sans doublon si elle est relancée.
      await app.get(StockService).onModuleInit();
      let current = await product(legacy.id);
      assert.equal(current.stock, 10);
      assert.equal(current.category, 'Épicerie');
      assert.ok(current.familyId);
      assert.equal((await product(legacy.id, 'manager', annexId)).stock, 0);
      await assertConsistent();

      // Familles : renommage recopié sur les articles, un seul niveau, pas de suppression si utilisée.
      const parent = await call('manager', 'POST', '/product-families', { name: 'Alimentation' });
      await call('manager', 'PATCH', `/product-families/${current.familyId}`, {
        name: 'Épicerie sèche',
        parentId: parent.id,
      });
      assert.equal((await product(legacy.id)).category, 'Épicerie sèche');
      await call('manager', 'POST', '/product-families', { name: 'X', parentId: current.familyId }, 400);
      await call('manager', 'POST', '/product-families', { name: 'Alimentation' }, 409);
      await call('manager', 'DELETE', `/product-families/${current.familyId}`, undefined, 409);

      // Vente au poids : 0,350 kg à 12,500 DT = 4,375 DT exactement.
      const cheese = await call('manager', 'POST', '/products', {
        name: 'Fromage', price: 12.5, barcode: 'K1', category: 'Crèmerie', unit: 'kg',
        stock: 5, lowStockThreshold: 1.5, taxRate: 19, purchasePrice: 8,
      });
      assert.equal(cheese.averageCost, 8);
      const sale = (items, role = 'cashier', status = 201, branch) =>
        call(role, 'POST', '/sales', {
          id: randomUUID(), discount: 0, paymentMethod: 'card',
          createdAt: new Date().toISOString(), items,
        }, status, branch);
      const weighed = await sale([{ productId: cheese.id, quantity: 0.35, expectedUnitPrice: 12.5 }]);
      assert.equal(weighed.amount, 4.375);
      assert.equal(weighed.items[0].unit, 'kg');
      assert.equal((await product(cheese.id)).stock, 4.65);
      const [ticket] = weighed.fiscalTickets;
      const printed = await call('manager', 'GET', `/fiscal/records/${ticket.recordId}/ticket`);
      assert.match(JSON.stringify(printed), /0\.350 kg x/);
      // Papier étroit : le taux de TVA d'une ligne pesée n'est jamais coupé.
      const narrow = await call('manager', 'GET', `/fiscal/records/${ticket.recordId}/ticket?width=32`);
      assert.match(narrow.lines.join('\n'), /\(TVA \d+%\) +4\.375/);
      assert.ok(narrow.lines.every((line) => line.length <= 32));
      // Une somme de petites pesées reste exacte au gramme.
      for (let index = 0; index < 3; index += 1) await sale([{ productId: cheese.id, quantity: 0.1 }]);
      assert.equal((await product(cheese.id)).stock, 4.35);
      await sale([{ productId: legacy.id, quantity: 1.5 }], 'cashier', 400);
      await sale([{ productId: cheese.id, quantity: 0.0005 }], 'cashier', 400);
      await sale([{ productId: cheese.id, quantity: 4.351 }], 'cashier', 409);
      assert.equal(
        (await prisma.saleItem.findFirstOrThrow({ where: { saleId: weighed.id } })).unitCost, 8,
      );
      await call('manager', 'POST', `/sales/${weighed.id}/refunds`, { reason: 'Retour' });
      assert.equal((await product(cheese.id)).stock, 4.7);
      const verification = await call('manager', 'POST', '/fiscal/verify');
      assert.match(JSON.stringify(verification), /"(valid|ok)":true/);

      // Les coûts ne sont visibles et modifiables que par les responsables.
      const seen = await product(cheese.id, 'cashier');
      assert.equal('averageCost' in seen, false);
      assert.equal('purchasePrice' in seen, false);
      await call('seller', 'POST', '/products', { name: 'Z', price: 1, barcode: 'Z1', purchasePrice: 1 }, 403);

      // Bon d'entrée : coût moyen pondéré (4,7 kg à 8 + 5,3 kg à 10 = 9,06) ; renvoi sans double effet.
      const entry = {
        id: randomUUID(), type: 'entry', warehouseId: branchId,
        lines: [{ productId: cheese.id, quantity: 5.3, unitCost: 10 }],
      };
      const created = await call('manager', 'POST', '/inventory/documents', entry);
      assert.equal(created.reference, 'BE-000001');
      await call('manager', 'POST', '/inventory/documents', entry);
      await call('manager', 'POST', '/inventory/documents', {
        ...entry, lines: [{ productId: cheese.id, quantity: 9 }],
      }, 409);
      current = await product(cheese.id);
      assert.deepEqual([current.stock, current.averageCost, current.purchasePrice], [10, 9.06, 10]);

      // Transfert vers une réserve puis vers l'annexe : le total ne change pas.
      await call('manager', 'POST', '/inventory/warehouses', { name: 'Réserve' }, 403);
      const reserve = await call('owner', 'POST', '/inventory/warehouses', { name: 'Réserve' });
      const transfer = (from, to, quantity, role = 'manager', status = 201) =>
        call(role, 'POST', '/inventory/documents', {
          id: randomUUID(), type: 'transfer', warehouseId: from, targetWarehouseId: to,
          lines: [{ productId: cheese.id, quantity }],
        }, status);
      await transfer(branchId, reserve.id, 6);
      await transfer(branchId, annexId, 1.5);
      current = await product(cheese.id);
      assert.deepEqual([current.stock, current.totalStock], [2.5, 10]);
      assert.equal((await product(cheese.id, 'cashier', annexId)).stock, 1.5);
      await transfer(branchId, reserve.id, 2.501, 'manager', 409);
      await transfer(annexId, branchId, 1, 'manager', 403);
      await transfer(branchId, branchId, 1, 'manager', 400);
      // Chaque établissement vend son propre stock, même si la réserve est pleine.
      await sale([{ productId: cheese.id, quantity: 2.6 }], 'cashier', 409);
      await call('owner', 'PATCH', `/inventory/warehouses/${reserve.id}`, { isActive: false }, 409);
      await call('owner', 'PATCH', `/inventory/warehouses/${branchId}`, { isActive: false }, 400);
      await assertConsistent();

      // Deux ventes simultanées ne peuvent pas vendre le même dernier article.
      const sellAtOnce = (productId, buyers) =>
        Promise.all(
          Array.from({ length: buyers }, () =>
            fetch(`${baseUrl}/sales`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token('cashier')}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: randomUUID(), discount: 0, paymentMethod: 'card',
                createdAt: new Date().toISOString(), items: [{ productId, quantity: 1 }],
              }),
            }).then((response) => response.status),
          ),
        );
      // Plusieurs manches : un interblocage dépend de l'instant et peut passer inaperçu.
      for (let round = 1; round <= 8; round += 1) {
        const last = await call('manager', 'POST', '/products', {
          name: `Dernier ${round}`, price: 1, barcode: `D${round}`, stock: 1,
        });
        assert.deepEqual((await sellAtOnce(last.id, 2)).sort(), [201, 409], `manche ${round}`);
        assert.equal((await product(last.id)).stock, 0);
      }
      const plenty = await call('manager', 'POST', '/products', { name: 'Abondant', price: 1, barcode: 'D100', stock: 10 });
      assert.deepEqual(await sellAtOnce(plenty.id, 4), [201, 201, 201, 201]);
      assert.equal((await product(plenty.id)).stock, 6);

      // Bon de sortie : motif obligatoire.
      const exit = { type: 'exit', warehouseId: branchId, lines: [{ productId: legacy.id, quantity: 2 }] };
      await call('manager', 'POST', '/inventory/documents', { id: randomUUID(), ...exit }, 400);
      await call('manager', 'POST', '/inventory/documents', { id: randomUUID(), ...exit, note: 'Casse' });
      assert.equal((await product(legacy.id)).stock, 8);

      // Inventaire : une vente faite après le comptage ne fausse pas l'écart.
      const count = await call('manager', 'POST', '/inventory/counts', { warehouseId: branchId });
      await call('manager', 'POST', '/inventory/counts', { warehouseId: branchId }, 409);
      await call('manager', 'POST', `/inventory/counts/${count.id}/validate`, undefined, 400);
      const counted = await call('manager', 'PUT', `/inventory/counts/${count.id}/lines`, {
        lines: [
          { productId: legacy.id, countedQuantity: 7 },
          { productId: cheese.id, countedQuantity: 2.75 },
        ],
      });
      assert.deepEqual(counted.lines.map((line) => line.difference), [-1, 0.25]);
      assert.equal(counted.differenceValue, 2.265);
      await sale([{ productId: legacy.id, quantity: 1 }]);
      await call('manager', 'POST', `/inventory/counts/${count.id}/validate`);
      await call('manager', 'POST', `/inventory/counts/${count.id}/validate`, undefined, 409);
      assert.equal((await product(legacy.id)).stock, 6);
      assert.equal((await product(cheese.id)).stock, 2.75);
      await assertConsistent();

      // Valeur du dépôt au coût moyen.
      const levels = await call('manager', 'GET', `/inventory/levels?warehouseId=${reserve.id}`);
      assert.equal(levels.totalValue, 54.36);

      // CSV : contrôle à blanc, tout ou rien, puis application.
      const upload = (content, apply, status = 201) => {
        const body = new FormData();
        body.append('file', new Blob([content]), 'articles.csv');
        return call('manager', 'POST', `/products/import${apply ? '?apply=true' : ''}`, body, status);
      };
      const csv = [
        'Code-barres;Nom;Famille;Unité;Prix TTC;TVA;Prix achat HT;Stock;Seuil alerte',
        '="001";"Café ""moulu""; 250 g";Boissons;pièce;1 250,500;19;;12;3',
        'K1;Fromage frais;Crèmerie;kg;13,2;19;;99;1,5',
      ].join('\r\n');
      const checked = await upload(csv, false);
      assert.deepEqual(
        [checked.created, checked.updated, checked.ignoredStock, checked.errorCount, checked.applied],
        [1, 1, 1, 0, false],
      );
      assert.equal((await products()).some((item) => item.barcode === '001'), false);
      const bad = await upload(`${csv}\r\n6,19E+12;Abîmé;;;1;19;;;`, true);
      assert.deepEqual([bad.applied, bad.errors[0].line], [false, 4]);
      assert.equal((await products()).some((item) => item.barcode === '001'), false);
      assert.equal((await upload(Buffer.from(csv, 'latin1'), true)).applied, true);
      const imported = (await products()).find((item) => item.barcode === '001');
      assert.deepEqual(
        [imported.name, imported.price, imported.stock], ['Café "moulu"; 250 g', 1250.5, 12],
      );
      current = await product(cheese.id);
      assert.deepEqual([current.price, current.stock, current.purchasePrice], [13.2, 2.75, 10]);
      // Un export se réimporte tel quel, et une formule est neutralisée.
      await call('manager', 'POST', '/products', { name: '=1+1', price: 1, barcode: 'F1' });
      const exported = await call('manager', 'GET', '/products/export');
      assert.match(exported, /;'=1\+1;/);
      const again = await upload(exported, true);
      assert.deepEqual([again.created, again.errorCount], [0, 0]);
      assert.equal((await products()).find((item) => item.barcode === 'F1').name, '=1+1');
      await call('cashier', 'GET', '/products/export', undefined, 403);

      // Isolation entre entreprises.
      const stranger = [randomUUID(), otherCompanyId];
      await call('owner', 'GET', `/inventory/levels?warehouseId=${branchId}`, undefined, 404, ...stranger);
      await call('owner', 'POST', '/inventory/documents', { ...entry, id: randomUUID() }, 404, ...stranger);
      await call('owner', 'POST', '/inventory/documents', entry, 409, ...stranger);
      await call('owner', 'POST', `/inventory/counts/${count.id}/cancel`, undefined, 404, ...stranger);
      await assertConsistent();
    } finally {
      if (serverStarted) await app.close();
      await purgeFiscal(prisma, [companyId]);
      const sales = await prisma.sale.findMany({ where: { companyId }, select: { id: true } });
      const payments = await prisma.payment.findMany({ where: { companyId }, select: { id: true } });
      await prisma.syncOutbox.deleteMany({
        where: { entityId: { in: [...sales, ...payments].map((row) => row.id) } },
      });
      await prisma.stockMovement.deleteMany({ where: { companyId } });
      await prisma.refund.deleteMany({ where: { companyId } });
      await prisma.payment.deleteMany({ where: { companyId } });
      await prisma.sale.deleteMany({ where: { companyId } });
      await prisma.user.deleteMany({ where: { companyId } });
      await prisma.cashRegister.deleteMany({ where: { companyId } });
      await prisma.branch.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: { in: [companyId, otherCompanyId] } } });
      await prisma.$disconnect();
    }
  },
);
