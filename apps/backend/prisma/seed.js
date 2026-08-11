const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const prisma = new PrismaClient();

async function main() {
  const company =
    (await prisma.company.findFirst()) ??
    (await prisma.company.create({
      data: {
        name: 'Caisse Demo',
      },
    }));

  const branch =
    (await prisma.branch.findFirst({ where: { companyId: company.id } })) ??
    (await prisma.branch.create({
      data: {
        companyId: company.id,
        name: 'Boutique centrale',
      },
    }));

  const permissionCodes = [
    'sales:read',
    'sales:write',
    'payments:read',
    'payments:write',
    'users:read',
    'roles:read',
  ];

  const permissions = [];
  for (const code of permissionCodes) {
    const permission =
      (await prisma.permission.findUnique({ where: { code } })) ??
      (await prisma.permission.create({
        data: {
          code,
          description: code,
        },
      }));
    permissions.push(permission);
  }

  const roleName = 'cashier';
  const role =
    (await prisma.role.findFirst({ where: { companyId: company.id, name: roleName } })) ??
    (await prisma.role.create({
      data: {
        companyId: company.id,
        name: roleName,
        description: 'Caisse mobile',
      },
    }));

  for (const permission of permissions) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId: role.id,
          permissionId: permission.id,
        },
      },
      update: {},
      create: {
        roleId: role.id,
        permissionId: permission.id,
      },
    });
  }

  const passwordHash = await bcrypt.hash('Password123!', 10);

  const user = await prisma.user.upsert({
    where: { email: 'caissier@caisse.com' },
    update: {
      password: passwordHash,
      companyId: company.id,
      firstName: 'Caissier',
      lastName: 'Demo',
    },
    create: {
      companyId: company.id,
      email: 'caissier@caisse.com',
      password: passwordHash,
      firstName: 'Caissier',
      lastName: 'Demo',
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

  console.log('Seeded demo company, branch, permissions, role and cashier user');
  console.log('Login: caissier@caisse.com / Password123!');
  console.log('Company ID:', company.id);
  console.log('Branch ID:', branch.id);
}

main()
  .catch((error) => {
    console.error('Seeding failed', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
