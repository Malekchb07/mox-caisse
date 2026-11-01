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
    code: 'cafe-medina',
    name: 'Café Medina',
    businessType: 'cafe',
    branchName: 'Salle principale',
    products: [
      { name: 'Café', price: 4.5, barcode: '001', category: 'Boissons', stock: 42 },
      { name: 'Croissant', price: 3.2, barcode: '002', category: 'Pâtisserie', stock: 18 },
      { name: 'Sandwich', price: 8, barcode: '003', category: 'Salé', stock: 10 },
      { name: 'Eau 50cl', price: 2, barcode: '004', category: 'Boissons', stock: 60 },
      { name: 'Thé à la menthe', price: 3.5, barcode: '005', category: 'Boissons', stock: 35 },
      { name: 'Jus d’orange', price: 5.5, barcode: '006', category: 'Boissons', stock: 4 },
      { name: 'Pain au chocolat', price: 3.5, barcode: '007', category: 'Pâtisserie', stock: 14 },
      { name: 'Makroudh', price: 2.5, barcode: '008', category: 'Pâtisserie', stock: 25 },
      { name: 'Brik à l’œuf', price: 6, barcode: '009', category: 'Salé', stock: 12 },
      { name: 'Salade tunisienne', price: 9, barcode: '010', category: 'Salé', stock: 0 },
    ],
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
    code: 'boutique-elissa',
    name: 'Boutique Elissa',
    businessType: 'clothing',
    branchName: 'Magasin centre-ville',
    products: [
      { name: 'T-shirt', price: 35, barcode: '101', category: 'Vêtements', stock: 24 },
      { name: 'Sac en cuir', price: 89, barcode: '102', category: 'Accessoires', stock: 8 },
      { name: 'Écharpe', price: 28, barcode: '103', category: 'Accessoires', stock: 16 },
    ],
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
    code: 'epicerie-centrale',
    name: 'Épicerie Centrale',
    businessType: 'grocery',
    branchName: 'Caisse 1',
    products: [
      { name: 'Eau minérale 1,5L', price: 1.2, barcode: '201', category: 'Boissons', stock: 36 },
      { name: 'Lait', price: 1.5, barcode: '202', category: 'Épicerie', stock: 20 },
      { name: 'Huile d’olive', price: 18, barcode: '203', category: 'Épicerie', stock: 12 },
    ],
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
          code: tenant.code,
          name: tenant.name,
          businessType: tenant.businessType,
        },
      });
    } else {
      company = await prisma.company.update({
        where: { id: company.id },
        data: { businessType: tenant.businessType, code: tenant.code },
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

    for (const product of tenant.products) {
      await prisma.product.upsert({
        where: {
          companyId_barcode: {
            companyId: company.id,
            barcode: product.barcode,
          },
        },
        update: {
          name: product.name,
          price: product.price,
          category: product.category,
          stock: product.stock,
        },
        create: {
          ...product,
          companyId: company.id,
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
