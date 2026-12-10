#!/usr/bin/env node
/**
 * Simulateur de la plateforme fiscale (développement et tests uniquement).
 *
 * Ce n'est PAS le protocole officiel NACEF : il reproduit les contrôles qu'une
 * plateforme centrale fera forcément sur les envois de la caisse, pour tester
 * la chaîne de transmission de bout en bout :
 *   - empreinte de chaque ticket recalculée (sha256(previousHash + "\n" + JSON canonique)) ;
 *   - continuité de la numérotation et du chaînage par établissement ;
 *   - doublons acceptés une seule fois (clé d'idempotence) ;
 *   - clôture acceptée seulement si tous ses tickets sont arrivés.
 *
 * Usage : node scripts/fiscal-platform-simulator.js [port]
 * puis FISCAL_GATEWAY_URL=http://localhost:<port> pour le serveur de caisse.
 * POST /_control {"mode":"down"|"up"|"reject"} simule une panne ou un refus.
 */
const http = require('node:http');
const { createHash, randomUUID } = require('node:crypto');

const GENESIS_HASH = '0'.repeat(64);

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

function chainHash(previousHash, payload) {
  return createHash('sha256').update(`${previousHash}\n${canonicalJson(payload)}`, 'utf8').digest('hex');
}

function createSimulator({ token } = {}) {
  const state = {
    mode: 'up',
    branches: new Map(), // registerId (une chaîne par caisse) -> { lastSequence, lastHash, lastClosure, lastClosureHash, hashes:Set }
    receipts: new Map(), // idempotencyKey -> reference
    received: [],
    requests: 0,
  };

  const branch = (id) => {
    if (!state.branches.has(id)) {
      state.branches.set(id, {
        lastSequence: 0,
        lastHash: GENESIS_HASH,
        lastClosure: 0,
        lastClosureHash: GENESIS_HASH,
        hashes: new Set(),
      });
    }
    return state.branches.get(id);
  };

  function acceptRecord(doc) {
    const b = branch(doc.issuer?.registerId ?? doc.issuer?.branchId);
    if (doc.sequence !== b.lastSequence + 1) {
      return [409, { message: `Séquence ${doc.sequence} reçue, ${b.lastSequence + 1} attendue.` }];
    }
    if (doc.previousHash !== b.lastHash) return [422, { message: 'Chaînage rompu.' }];
    if (chainHash(doc.previousHash, doc.payload) !== doc.hash) return [422, { message: 'Empreinte invalide.' }];
    if (!doc.issuer?.taxId) return [422, { message: 'Matricule fiscal manquant.' }];
    b.lastSequence = doc.sequence;
    b.lastHash = doc.hash;
    b.hashes.add(doc.hash);
    return null;
  }

  function acceptClosure(doc) {
    const b = branch(doc.issuer?.registerId ?? doc.issuer?.branchId);
    if (doc.number !== b.lastClosure + 1) {
      return [409, { message: `Clôture ${doc.number} reçue, ${b.lastClosure + 1} attendue.` }];
    }
    if (doc.previousHash !== b.lastClosureHash) return [422, { message: 'Chaînage des clôtures rompu.' }];
    if (doc.lastSequence !== null && doc.lastSequence > b.lastSequence) {
      return [409, { message: 'Tickets de la clôture pas encore reçus.' }];
    }
    b.lastClosure = doc.number;
    b.lastClosureHash = doc.hash;
    return null;
  }

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const send = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      let doc;
      try {
        doc = raw ? JSON.parse(raw) : {};
      } catch {
        return send(400, { message: 'JSON invalide.' });
      }
      if (req.method === 'POST' && req.url === '/_control') {
        state.mode = doc.mode;
        return send(200, { mode: state.mode });
      }
      if (req.method === 'GET' && req.url === '/_state') {
        return send(200, {
          mode: state.mode,
          requests: state.requests,
          received: state.received.length,
          branches: Object.fromEntries(
            [...state.branches].map(([id, b]) => [id, { lastSequence: b.lastSequence, lastClosure: b.lastClosure }]),
          ),
        });
      }
      state.requests += 1;
      if (token && req.headers.authorization !== `Bearer ${token}`) return send(401, { message: 'Non autorisé.' });
      if (state.mode === 'down') return send(503, { message: 'Plateforme indisponible.' });
      if (state.mode === 'reject') return send(422, { message: 'Document refusé (simulation).' });

      const key = req.headers['idempotency-key'];
      if (key && state.receipts.has(key)) return send(200, { reference: state.receipts.get(key), duplicate: true });

      let error;
      if (req.method === 'POST' && req.url === '/records') error = acceptRecord(doc);
      else if (req.method === 'POST' && req.url === '/closures') error = acceptClosure(doc);
      else return send(404, { message: 'Route inconnue.' });
      if (error) return send(error[0], error[1]);

      const reference = `SIM-${randomUUID().slice(0, 8).toUpperCase()}`;
      if (key) state.receipts.set(key, reference);
      state.received.push({ kind: req.url.slice(1), doc });
      return send(201, { reference });
    });
  });

  return { server, state };
}

module.exports = { createSimulator, chainHash, canonicalJson };

if (require.main === module) {
  const port = Number(process.argv[2] ?? 4010);
  const { server } = createSimulator({ token: process.env.FISCAL_GATEWAY_TOKEN });
  server.listen(port, () => {
    console.log(`Simulateur de plateforme fiscale sur http://localhost:${port} (pas le protocole officiel NACEF).`);
  });
}
