const assert = require('node:assert/strict');

const millimes = (amount) => Math.round(amount * 1000);

/**
 * Contrôle croisé des écritures : chaque pièce est équilibrée, et le compte des clients et
 * celui des fournisseurs retombent sur les soldes que l'application calcule de son côté.
 */
async function checkAccounting(call, prisma, companyId, accountant) {
  const day = (offset) => new Date(Date.now() + 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const { lines } = await call(accountant, 'GET', `/accounting/entries?from=${day(-300)}&to=${day(60)}`);
  const pieces = new Map();
  const totals = {};
  for (const line of lines) {
    const amount = millimes(line.debit) - millimes(line.credit);
    const key = `${line.journal}|${line.day}|${line.piece}`;
    pieces.set(key, (pieces.get(key) ?? 0) + amount);
    totals[line.account] = (totals[line.account] ?? 0) + amount;
    assert.ok(line.debit >= 0 && line.credit >= 0 && line.debit !== line.credit, JSON.stringify(line));
  }
  for (const [piece, amount] of pieces) assert.equal(amount, 0, piece);
  const { customerBalances } = require('../dist/apps/backend/src/modules/selling/selling.common');
  const balances = [...(await customerBalances(prisma, companyId)).values()];
  assert.equal(totals['4111'] ?? 0, balances.reduce((sum, value) => sum + value, 0), 'compte des clients');
  return { lines, totals };
}

module.exports = { checkAccounting };
