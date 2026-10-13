const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const prisma = new PrismaClient();

const DEMO_PASSWORD = 'Password123!';

const PERMISSION_CODES = [
  'sales:read',
  'sales:write',
  'payments:read',
  'payments:write',
  'users:read',
  'roles:read',
  'catalog:read',
  'catalog:write',
  'reports:read',
];

const TENANTS = [
  {
    name: 'Café Medina',
    businessType: 'cafe',
    branchName: 'Salle principale',
    users: [
      {
        email: 'serveur@caisse.com',
        firstName: 'Amine',
        lastName: 'Trabelsi',
        role: { code: 'waiter', name: 'Serveur', description: 'Prise de commande en salle' },
      },
      {
        email: 'gerant@caisse.com',
        firstName: 'Sonia',
        lastName: 'Ben Ali',
        role: { code: 'manager', name: 'Gérant', description: 'Pilotage du café' },
      },
      {
        email: 'cuisine@caisse.com',
        firstName: 'Karim',
        lastName: 'Jebali',
        role: { code: 'kitchen', name: 'Cuisine', description: 'Affichage cuisine' },
      },
    ],
  },
  {
    name: 'Boutique Elissa',
    businessType: 'clothing',
    branchName: 'Magasin centre-ville',
    users: [
      {
        email: 'vendeur@caisse.com',
        firstName: 'Nour',
        lastName: 'Mansour',
        role: { code: 'seller', name: 'Vendeur', description: 'Vente en boutique' },
      },
    ],
  },
  {
    name: 'Épicerie Centrale',
    businessType: 'grocery',
    branchName: 'Caisse 1',
    users: [
      {
        email: 'caissier@caisse.com',
        firstName: 'Caissier',
        lastName: 'Demo',
        role: { code: 'cashier', name: 'Caissier', description: 'Encaissement' },
      },
    ],
  },
];

async function ensurePermissions() {
  const permissions = [];
  for (const code of PERMISSION_CODES) {
    const permission =
      (await prisma.permission.findUnique({ where: { code } })) ??
      (await prisma.permission.create({
        data: { code, description: code },
      }));
    permissions.push(permission);
  }
  return permissions;
}

async function ensureRole(companyId, role, permissions) {
  const existing = await prisma.role.findFirst({
    where: { companyId, code: role.code },
  });
  const record =
    existing ??
    (await prisma.role.create({
      data: {
        companyId,
        code: role.code,
        name: role.name,
        description: role.description,
      },
    }));

  for (const permission of permissions) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId: record.id,
          permissionId: permission.id,
        },
      },
      update: {},
      create: {
        roleId: record.id,
        permissionId: permission.id,
      },
    });
  }

  return record;
}

async function main() {
  const permissions = await ensurePermissions();
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  for (const tenant of TENANTS) {
    let company = await prisma.company.findFirst({ where: { name: tenant.name } });
    if (!company) {
      company = await prisma.company.create({
        data: {
          name: tenant.name,
          businessType: tenant.businessType,
        },
      });
    } else {
      company = await prisma.company.update({
        where: { id: company.id },
        data: { businessType: tenant.businessType },
      });
    }

    let branch = await prisma.branch.findFirst({ where: { companyId: company.id } });
    if (!branch) {
      branch = await prisma.branch.create({
        data: {
          companyId: company.id,
          name: tenant.branchName,
        },
      });
    }

    for (const staff of tenant.users) {
      const role = await ensureRole(company.id, staff.role, permissions);
      const user = await prisma.user.upsert({
        where: { email: staff.email },
        update: {
          password: passwordHash,
          companyId: company.id,
          defaultBranchId: branch.id,
          firstName: staff.firstName,
          lastName: staff.lastName,
        },
        create: {
          companyId: company.id,
          defaultBranchId: branch.id,
          email: staff.email,
          password: passwordHash,
          firstName: staff.firstName,
          lastName: staff.lastName,
        },
      });

      await prisma.userRole.upsert({
        where: {
          userId_roleId: {
            userId: user.id,
            roleId: role.id,
          },
        },
        update: {},
        create: {
          userId: user.id,
          roleId: role.id,
        },
      });
    }
  }

  const legacyCompany = await prisma.company.findFirst({ where: { name: 'Caisse Demo' } });
  if (legacyCompany) {
    await prisma.company.update({
      where: { id: legacyCompany.id },
      data: { businessType: 'grocery' },
    });
  }

  console.log('Seeded café, boutique and grocery workspaces');
  console.log(`Mot de passe démo: ${DEMO_PASSWORD}`);
  console.log('serveur@caisse.com  → Café / interface salle');
  console.log('vendeur@caisse.com  → Boutique / interface retail');
  console.log('caissier@caisse.com → Épicerie / interface caisse');
  console.log('gerant@caisse.com   → Café / back-office (web) ou caisse (mobile)');
  console.log('cuisine@caisse.com  → Café / écran cuisine');
}

main()
  .catch((error) => {
    console.error('Seeding failed', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
