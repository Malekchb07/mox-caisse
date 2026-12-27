// Prépare la base du déploiement Render : tables, puis données de démonstration
// uniquement si la base est vide (un redéploiement ne touche pas aux ventes).
'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const backend = path.resolve(__dirname, '../../apps/backend');
const fromBackend = { paths: [backend] };
const { PrismaClient } = require(require.resolve('@prisma/client', fromBackend));

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: backend, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`Échec de : node ${args.join(' ')}`);
}

async function waitForDatabase(prisma) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return;
    } catch (error) {
      if (attempt >= 12) throw error;
      console.log(`Base pas encore joignable (essai ${attempt}/12)…`);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL est absent.');
  // Le mot de passe par défaut figure dans le dépôt : refusé sur une adresse publique.
  if ((process.env.DEMO_PASSWORD ?? '').length < 10) {
    throw new Error('DEMO_PASSWORD doit être défini (10 caractères minimum).');
  }
  const prisma = new PrismaClient();
  try {
    await waitForDatabase(prisma);
    run([require.resolve('prisma/build/index.js', fromBackend), 'db', 'push', '--skip-generate']);
    if ((await prisma.company.count()) > 0) {
      console.log('Base déjà remplie : données conservées.');
      return;
    }
    run(['prisma/seed.js']);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
