require('dotenv').config({ path: require('node:path').resolve(__dirname, '../../../.env') });
require('reflect-metadata');

const assert = require('node:assert/strict');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const http = require('node:http');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { ValidationPipe } = require('@nestjs/common');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { AppModule } = require('../dist/apps/backend/src/app.module');
const { WebhooksService } = require('../dist/apps/backend/src/modules/connections/webhooks.service');
const { API_SCOPE_NAMES } = require('../dist/packages/types/src');
const { purgeFiscal } = require('./fiscal-test-utils');

const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';
const listen = (server) =>
  new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)));
const bodyOf = async (req) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
};

test('clés d’accès, API, MCP, outils prévenus et Claude', { timeout: 90000 }, async () => {
  process.env.ALLOW_LOCAL_SERVICES = '1';
  const prisma = new PrismaClient();
  const [companyId, foreignCompanyId, branchId, secondBranchId, foreignBranchId] = Array.from({ length: 5 }, randomUUID);
  const users = {};
  const received = [];
  let toolStatus = 200;
  const tool = http.createServer(async (req, res) => {
    received.push({ headers: req.headers, body: await bodyOf(req) });
    res.writeHead(toolStatus).end();
  });
  const goodKey = randomBytes(16).toString('hex');
  const asked = [];
  let answers = [];
  const claude = http.createServer(async (req, res) => {
    const body = await bodyOf(req);
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== `Bearer ${goodKey}`) {
      return res.writeHead(401).end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid' } }));
    }
    if (req.method === 'GET') return res.end(JSON.stringify({ type: 'model', id: 'claude-opus-5-6' }));
    asked.push({ headers: req.headers, body: JSON.parse(body) });
    return res.end(JSON.stringify({
      id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 }, ...answers.shift(),
    }));
  });
  let app;
  let mcp;
  try {
    const toolUrl = await listen(tool);
    process.env.ANTHROPIC_BASE_URL = await listen(claude);
    for (const [company, branches] of [[companyId, [branchId, secondBranchId]], [foreignCompanyId, [foreignBranchId]]]) {
      await prisma.company.create({ data: { id: company, name: `Connexions ${company}` } });
      for (const id of branches) await prisma.branch.create({ data: { id, companyId: company, name: id === secondBranchId ? 'Annexe' : 'Centre' } });
    }
    for (const [key, role, company, branch] of [
      ['owner', 'owner', companyId, branchId],
      ['annex', 'owner', companyId, secondBranchId],
      ['manager', 'manager', companyId, branchId],
      ['foreign', 'owner', foreignCompanyId, foreignBranchId],
    ]) {
      const id = randomUUID();
      const email = `${id}@example.invalid`;
      await prisma.user.create({ data: { id, companyId: company, defaultBranchId: branch, email, password: 'x', firstName: key } });
      users[key] = jwt.sign({ id, email, companyId: company, branchId: branch, roles: [role], permissions: [] }, jwtSecret, { expiresIn: '5m' });
    }
    app = await NestFactory.create(AppModule, { logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const http_ = async (headers, method, route, body, status) => {
      const response = await fetch(base + route, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const content = await response.text();
      assert.equal(response.status, status, `${method} ${route}: ${content}`);
      return content ? JSON.parse(content) : undefined;
    };
    const call = (user, method, route, body, status = method === 'POST' ? 201 : 200) =>
      http_({ Authorization: `Bearer ${users[user]}` }, method, route, body, status);
    const api = (key, method, route, body, status = method === 'POST' ? 201 : 200) =>
      http_({ 'X-Api-Key': key }, method, `/v1${route}`, body, status);
    const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);

    const product = (name, stock, extra = {}) =>
      call('owner', 'POST', '/products', { name, price: 10, barcode: `C-${randomUUID()}`, stock, ...extra });
    const coffee = await product('Café moulu', 5, { purchasePrice: 6 });
    const service = await product('Emballage cadeau');
    await call('foreign', 'POST', '/products', { name: 'Étranger', price: 3, barcode: `C-${randomUUID()}` });

    // --- Clés : au propriétaire seul, montrées une fois, gardées sous forme d'empreinte.
    await call('manager', 'GET', '/connections/keys', undefined, 403);
    await call('manager', 'POST', '/connections/keys', { name: 'x', scopes: ['products:read'] }, 403);
    await call('owner', 'POST', '/connections/keys', { name: 'x', scopes: ['tout'] }, 400);
    await call('owner', 'POST', '/connections/keys', { name: 'x', scopes: ['products:read'], lastDay: '2020-01-01' }, 400);
    const makeKey = async (name, scopes, extra = {}, user = 'owner') =>
      call(user, 'POST', '/connections/keys', { name, scopes, ...extra });
    const shop = await makeKey('Marketplace', ['products:read', 'stock:read', 'orders:read', 'orders:write']);
    const full = await makeKey('Tout', API_SCOPE_NAMES, { lastDay: today });
    const annex = await makeKey('Annexe', API_SCOPE_NAMES, {}, 'annex');
    const narrow = await makeKey('Prix', ['products:read']);
    assert.match(shop.key, /^mox_[\w-]{43}$/);
    const stored = await prisma.apiKey.findUniqueOrThrow({ where: { id: shop.id } });
    assert.equal(stored.keyHash, createHash('sha256').update(shop.key).digest('hex'));
    const listed = await call('owner', 'GET', '/connections/keys');
    assert.equal(listed.length, 4);
    assert.ok(!JSON.stringify(listed).includes(shop.key.slice(12)) && !JSON.stringify(listed).includes(stored.keyHash));
    assert.equal(listed.find((row) => row.id === annex.id).branchName, 'Annexe');

    // Une clé n'ouvre aucune page interne, et une session n'ouvre pas l'API des outils.
    for (const route of ['/products', '/connections/keys', '/customers']) {
      await http_({ Authorization: `Bearer ${full.key}` }, 'GET', route, undefined, 401);
    }
    await http_({ Authorization: `Bearer ${users.owner}` }, 'GET', '/v1/products', undefined, 401);
    await http_({}, 'GET', '/v1/products', undefined, 401);
    await api(`mox_${'a'.repeat(43)}`, 'GET', '/products', undefined, 401);

    // --- Lecture : seulement les droits accordés.
    const about = await http_({ Authorization: `Bearer ${narrow.key}` }, 'GET', '/v1', undefined, 200);
    assert.deepEqual(about.operations.map(({ route }) => route), ['GET /v1/products']);
    const plain = (await api(narrow.key, 'GET', '/products')).products;
    assert.deepEqual(plain.map(({ name }) => name), ['Café moulu', 'Emballage cadeau']);
    assert.equal(plain[0].stock, undefined);
    assert.ok(!/purchase|cost/i.test(JSON.stringify(plain)));
    for (const route of ['/stock/low', '/orders', `/reports/sales?from=${today}&to=${today}&groupBy=day`, '/delivery-zones']) {
      await api(narrow.key, 'GET', route, undefined, 403);
    }
    const [first] = (await api(shop.key, 'GET', '/products?search=caf%C3%A9&limit=1')).products;
    assert.deepEqual([first.id, first.stock, first.available, first.price], [coffee.id, 5, 5, 10]);
    assert.equal((await api(shop.key, 'GET', '/products?limit=1')).hasMore, true);
    assert.equal((await api(shop.key, 'GET', '/products?limit=1&page=2')).products[0].id, service.id);
    assert.equal((await api(annex.key, 'GET', '/products?search=caf%C3%A9')).products[0].stock, 0);
    assert.deepEqual((await api(annex.key, 'GET', '/stock/low')).products.map(({ id }) => id), [coffee.id]);
    for (const query of ['limit=0', 'limit=x', 'inconnu=1', 'page=1.5']) {
      await api(shop.key, 'GET', `/products?${query}`, undefined, 400);
    }

    // --- Outil prévenu : clé et signature, sans coordonnées de client.
    const hook = {
      name: 'Ma marketplace', targetUrl: `${toolUrl}/avis`, events: ['order.changed', 'products.changed'],
      keyHeader: 'Authorization', toolKey: 'cle-de-l-outil', isActive: true,
    };
    await call('manager', 'POST', '/connections/webhooks', hook, 403);
    await call('owner', 'POST', '/connections/webhooks', { ...hook, targetUrl: 'ftp://x' }, 400);
    await call('owner', 'POST', '/connections/webhooks', { ...hook, targetUrl: 'http://a:b@x.tn' }, 400);
    await call('owner', 'POST', '/connections/webhooks', { ...hook, toolKey: 'deux\nlignes' }, 400);
    process.env.ALLOW_LOCAL_SERVICES = '';
    for (const targetUrl of ['http://exemple.tn', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://169.254.169.254/']) {
      await call('owner', 'POST', '/connections/webhooks', { ...hook, targetUrl }, 400);
    }
    process.env.ALLOW_LOCAL_SERVICES = '1';
    const webhook = await call('owner', 'POST', '/connections/webhooks', hook);
    assert.match(webhook.signingSecret, /^whsec_/);
    const sameHook = (await call('owner', 'GET', '/connections/webhooks'))[0];
    assert.equal(sameHook.hasToolKey, true);
    assert.ok(!JSON.stringify(sameHook).includes(hook.toolKey) && !sameHook.signingSecret);
    const row = await prisma.webhook.findUniqueOrThrow({ where: { id: webhook.id } });
    assert.ok(!JSON.stringify(row).includes(hook.toolKey) && !JSON.stringify(row).includes(webhook.signingSecret));
    const check = ({ headers, body }) => {
      const signed = createHmac('sha256', Buffer.from(webhook.signingSecret.slice(6), 'base64'))
        .update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${body}`).digest('base64');
      assert.equal(headers['webhook-signature'], `v1,${signed}`);
      return JSON.parse(body);
    };
    await call('owner', 'POST', `/connections/webhooks/${webhook.id}/test`, undefined, 204);
    assert.equal(received[0].headers.authorization, `Bearer ${hook.toolKey}`);
    assert.equal(check(received[0]).type, 'test');
    toolStatus = 401;
    assert.match((await call('owner', 'POST', `/connections/webhooks/${webhook.id}/test`, undefined, 400)).message, /refuse la clé/);
    toolStatus = 200;
    await call('foreign', 'POST', `/connections/webhooks/${webhook.id}/test`, undefined, 404);
    await call('foreign', 'DELETE', `/connections/webhooks/${webhook.id}`, undefined, 404);

    // --- Commande d'un outil : une seule fois, à accepter, sans survente.
    const order = {
      externalId: 'MP-1001', name: 'Amel Test', phone: '20 111 222', method: 'pickup',
      note: 'Sonner chez Amel', items: [{ productId: coffee.id, quantity: 3 }], expectedTotal: 30,
    };
    await api(narrow.key, 'POST', '/orders', order, 403);
    await api(shop.key, 'POST', '/orders', { ...order, expectedTotal: 25 }, 409);
    await api(shop.key, 'POST', '/orders', { ...order, status: 'ready' }, 400);
    await api(shop.key, 'POST', '/orders', { ...order, items: [{ productId: coffee.id, quantity: 6 }] }, 409);
    await api(shop.key, 'POST', '/orders', { ...order, items: [] }, 400);
    await api(shop.key, 'POST', '/orders', { ...order, method: 'delivery' }, 400);
    const sent = await Promise.all(Array.from({ length: 4 }, () => api(shop.key, 'POST', '/orders', order)));
    assert.equal(new Set(sent.map(({ id }) => id)).size, 1);
    assert.equal(await prisma.customerOrder.count({ where: { companyId } }), 1);
    assert.deepEqual([sent[0].status, sent[0].total, sent[0].externalId, sent[0].customer], ['new', 30, 'MP-1001', undefined]);
    assert.ok(!/Amel|20111222/.test(JSON.stringify(sent)));
    assert.equal((await api(full.key, 'GET', '/orders?externalId=MP-1001')).orders[0].customer.name, 'Amel Test');
    assert.equal((await api(annex.key, 'GET', '/orders')).orders.length, 0);
    assert.equal((await api(shop.key, 'GET', '/products?search=caf%C3%A9')).products[0].available, 2);
    await api(shop.key, 'POST', '/orders', { ...order, externalId: 'MP-1002' }, 409);
    await api(annex.key, 'POST', '/orders/MP-1001/cancel', undefined, 404);
    const seen = (await call('owner', 'GET', '/orders'))[0];
    assert.deepEqual([seen.channel, seen.externalId, seen.events[0].label], ['external', 'MP-1001', 'Reçue de « Marketplace »']);
    await call('owner', 'POST', `/orders/${seen.id}/accept`);

    const { orders } = await api(shop.key, 'GET', `/orders?status=confirmed&from=${today}&to=${today}`);
    assert.equal(orders.length, 1);

    // --- Avis envoyés : commande puis articles, repris après un échec.
    const hooks = app.get(WebhooksService);
    received.length = 0;
    toolStatus = 500;
    const settle = async (done) => {
      for (let round = 0; round < 40 && !done(); round += 1) {
        await hooks.tick();
        await new Promise((next) => setTimeout(next, 250));
      }
      assert.ok(done(), JSON.stringify(received.map(({ body }) => body)));
    };
    await settle(() => received.length >= 2);
    let deliveries = await call('owner', 'GET', '/connections/deliveries');
    assert.ok(deliveries.some(({ status, attempts, error }) => status === 'queued' && attempts === 1 && /500/.test(error)));
    assert.deepEqual(await call('foreign', 'GET', '/connections/deliveries'), []);
    toolStatus = 200;
    received.length = 0;
    await prisma.webhookDelivery.updateMany({ where: { webhookId: webhook.id }, data: { nextAttemptAt: new Date() } });
    await settle(() => received.some(({ body }) => body.includes('products.changed')) && received.some(({ body }) => body.includes('order.changed')));
    const notices = received.map(check);
    const orderNotice = notices.find(({ type }) => type === 'order.changed');
    assert.deepEqual([orderNotice.data.order.externalId, orderNotice.data.order.status], ['MP-1001', 'confirmed']);
    const stockNotice = notices.find(({ type }) => type === 'products.changed');
    assert.equal(stockNotice.data.products.find(({ id }) => id === coffee.id).available, 2);
    assert.ok(!/Amel|20111222|Étranger/.test(JSON.stringify(notices)));
    received.length = 0;
    await call('owner', 'PATCH', `/products/${service.id}`, { name: service.name, barcode: service.barcode, price: 4 });
    await settle(() => received.some(({ body }) => body.includes('Emballage')));
    assert.equal(check(received.find(({ body }) => body.includes('Emballage'))).data.products[0].price, 4);
    // Une écriture longue, validée après coup, n'est pas oubliée.
    received.length = 0;
    await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { id: service.id }, data: { price: 5 } });
      await new Promise((next) => setTimeout(next, 3500));
      await hooks.tick();
    });
    assert.equal(received.length, 0);
    await settle(() => received.length > 0);
    assert.equal(check(received[0]).data.products[0].price, 5);

    // La clé de l'outil ne suit pas un changement de serveur.
    const { toolKey: _key, ...kept } = hook;
    assert.equal((await call('owner', 'PUT', `/connections/webhooks/${webhook.id}`, kept)).hasToolKey, true);
    assert.equal((await call('owner', 'PUT', `/connections/webhooks/${webhook.id}`, { ...kept, targetUrl: 'https://exemple.tn/x', isActive: false })).hasToolKey, false);
    assert.notEqual((await call('owner', 'POST', `/connections/webhooks/${webhook.id}/secret`)).signingSecret, webhook.signingSecret);

    const cancelled = await api(shop.key, 'POST', '/orders/MP-1001/cancel', undefined, 200);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal((await api(shop.key, 'GET', '/products?search=caf%C3%A9')).products[0].available, 5);

    // --- Ventes : la marge demande son droit.
    await call('owner', 'POST', '/sales', {
      id: randomUUID(),
      items: [{ productId: coffee.id, quantity: 2 }], paymentMethod: 'cash', amountReceived: 20,
    });
    const report = `/reports/sales?from=${today}&to=${today}&groupBy=product`;
    const sales = await api(full.key, 'GET', report);
    assert.deepEqual([sales.totals.net, sales.rows[0].label, sales.rows[0].quantity], [20, 'Café moulu', 2]);
    assert.equal(typeof sales.totals.margin, 'number');
    const noCosts = await makeKey('Ventes', ['sales:read']);
    assert.equal((await api(noCosts.key, 'GET', report)).totals.margin, undefined);
    assert.equal((await api(annex.key, 'GET', report)).totals.net, 0);
    await api(full.key, 'GET', '/reports/sales?from=2020-01-01&to=2026-01-01&groupBy=day', undefined, 400);
    await api(full.key, 'GET', report.replace('product', 'user'), undefined, 400);

    // --- MCP, avec le client officiel : version actuelle, puis ancienne poignée de main.
    const connect = async (key, options) => {
      const client = new Client({ name: 'essai', version: '1' }, options);
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${key}` } },
      }));
      return client;
    };
    for (const options of [{ versionNegotiation: { mode: 'auto' } }, undefined]) {
      mcp = await connect(shop.key, options);
      const { tools } = await mcp.listTools();
      assert.deepEqual(tools.map(({ name }) => name).sort(), ['cancel_order', 'create_order', 'list_delivery_zones', 'list_low_stock', 'list_orders', 'list_products']);
      assert.equal(tools.find(({ name }) => name === 'list_products').inputSchema.properties.limit.type, 'integer');
      const result = await mcp.callTool({ name: 'list_products', arguments: { search: 'café' } });
      assert.equal(JSON.parse(result.content[0].text).products[0].id, coffee.id);
      const refused = await mcp.callTool({ name: 'cancel_order', arguments: { externalId: 'ABSENTE' } });
      assert.equal(refused.isError, true);
      assert.match(refused.content[0].text, /introuvable/);
      await mcp.close();
    }
    await assert.rejects(connect(`mox_${'b'.repeat(43)}`));

    // --- Claude : clé vérifiée et chiffrée, lecture seule, aucune donnée de client.
    await call('manager', 'GET', '/connections/claude', undefined, 403);
    const ask = (question, status, history = []) => call('owner', 'POST', '/connections/claude/questions', { question, history }, status);
    await ask('Bonjour', 400);
    assert.match((await call('owner', 'PUT', '/connections/claude', { apiKey: 'fausse', dailyLimit: 3 }, 400)).message, /refuse cette clé/);
    assert.deepEqual(await call('owner', 'PUT', '/connections/claude', { apiKey: goodKey, dailyLimit: 3 }), { hasKey: true, dailyLimit: 3, usedToday: 0 });
    assert.ok(!JSON.stringify(await prisma.assistantSettings.findUnique({ where: { companyId } })).includes(goodKey));
    answers = [
      {
        stop_reason: 'tool_use',
        content: [
          { type: 'thinking', thinking: '', signature: 'sig' },
          { type: 'tool_use', id: 'toolu_1', name: 'sales_report', input: { from: today, to: today, groupBy: 'product' } },
          { type: 'tool_use', id: 'toolu_2', name: 'list_orders', input: {} },
          { type: 'tool_use', id: 'toolu_3', name: 'list_products', input: { limit: 0 } },
        ],
      },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Vous avez vendu 20,000 TND.' }] },
    ];
    const reply = await ask('Combien ai-je vendu ?', 201, [{ question: 'Bonjour', answer: 'Bonjour !' }]);
    assert.equal(reply.answer, 'Vous avez vendu 20,000 TND.');
    const [opening, second] = asked;
    assert.deepEqual([opening.body.model, opening.body.fallbacks, opening.body.output_config.effort], ['claude-opus-5-6', 'default', 'medium']);
    assert.match(opening.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
    assert.deepEqual(opening.body.tools.map(({ name }) => name).sort(), ['list_low_stock', 'list_orders', 'list_products', 'sales_report']);
    assert.equal(second.body.messages[3].content[0].signature, 'sig');
    const results = second.body.messages[4].content;
    assert.deepEqual(results.map((item) => Boolean(item.is_error)), [false, false, true]);
    assert.match(JSON.stringify(results[0].content), /Café moulu/);
    assert.ok(!/Amel|20111222/.test(JSON.stringify(asked)));
    answers = [{ stop_reason: 'refusal', content: [] }];
    await ask('Refus', 502);
    answers = [{ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }];
    await ask('Encore', 201);
    await ask('Trop', 429);
    assert.equal((await call('owner', 'GET', '/connections/claude')).usedToday, 3);
    await call('owner', 'DELETE', '/connections/claude', undefined, 204);
    assert.equal((await call('owner', 'GET', '/connections/claude')).hasKey, false);

    // --- Retrait, expiration, excès d'appels.
    await call('foreign', 'DELETE', `/connections/keys/${narrow.id}`, undefined, 404);
    await call('owner', 'DELETE', `/connections/keys/${narrow.id}`);
    await api(narrow.key, 'GET', '/products', undefined, 401);
    await prisma.apiKey.update({ where: { id: full.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await api(full.key, 'GET', '/products', undefined, 401);
    const statuses = await Promise.all(Array.from({ length: 125 }, () =>
      fetch(`${base}/v1`, { headers: { 'X-Api-Key': noCosts.key } }).then((response) => response.status)));
    assert.ok(statuses.includes(429) && statuses.includes(200));

    // --- Journal : qui a donné l'accès, quel outil a agi, et aucun secret.
    const entries = await prisma.activityEntry.findMany({ where: { companyId } });
    const journal = JSON.stringify(entries);
    for (const secret of [shop.key, hook.toolKey, goodKey, webhook.signingSecret, toolUrl]) assert.ok(!journal.includes(secret));
    assert.equal(entries.filter(({ action }) => action === 'api.order').length, 1);
    assert.equal(entries.find(({ action }) => action === 'api.order').userName, 'Outil « Marketplace »');
    assert.ok(entries.some(({ action, target }) => action === 'DELETE /connections/keys/:id' && target === 'Prix'));
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    await mcp?.close().catch(() => undefined);
    await app?.close();
    tool.close();
    claude.close();
    delete process.env.ANTHROPIC_BASE_URL;
    const companies = [companyId, foreignCompanyId];
    const where = { companyId: { in: companies } };
    await purgeFiscal(prisma, companies);
    for (const table of [
      'stockMovement', 'payment', 'refund', 'sale', 'product', 'cashRegisterSession', 'cashRegister',
      'client', 'user', 'branch',
    ]) await prisma[table].deleteMany({ where });
    await prisma.company.deleteMany({ where: { id: { in: companies } } });
    await prisma.$disconnect();
  }
});
