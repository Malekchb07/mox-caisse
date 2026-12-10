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
const { purgeFiscal } = require('./fiscal-test-utils');

const prisma = new PrismaClient();
const jwtSecret = process.env.JWT_SECRET ?? 'dev-signing-secret';

function accessToken({ userId, companyId, branchId, role }) {
  return jwt.sign(
    {
      id: userId,
      email: `${role}@example.invalid`,
      companyId,
      branchId,
      roles: [role],
      permissions: [],
    },
    jwtSecret,
    { expiresIn: '5m' },
  );
}

test(
  'administration APIs persist resources and enforce tenant and role boundaries',
  { timeout: 30000 },
  async () => {
    const companyId = randomUUID();
    const foreignCompanyId = randomUUID();
    const branchId = randomUUID();
    const foreignBranchId = randomUUID();
    const ownerId = randomUUID();
    const managerId = randomUUID();
    const cashierId = randomUUID();
    const permissionId = randomUUID();
    const createdUserIds = [];
    const createdBranchIds = [];
    const app = await NestFactory.create(AppModule, { logger: false });
    let serverStarted = false;

    try {
      await prisma.$connect();
      await prisma.company.create({ data: { id: companyId, name: `Admin ${companyId}` } });
      await prisma.company.create({
        data: { id: foreignCompanyId, name: `Foreign ${foreignCompanyId}` },
      });
      await prisma.branch.create({ data: { id: branchId, companyId, name: 'Main branch' } });
      await prisma.branch.create({
        data: { id: foreignBranchId, companyId: foreignCompanyId, name: 'Foreign branch' },
      });
      await prisma.permission.create({
        data: {
          id: permissionId,
          code: `admin:test:${permissionId}`,
          description: 'Integration permission',
        },
      });
      const roles = {};
      for (const [code, company] of [
        ['owner', companyId],
        ['manager', companyId],
        ['cashier', companyId],
        ['owner', foreignCompanyId],
      ]) {
        const role = await prisma.role.create({
          data: {
            companyId: company,
            code,
            name: `${code}-${company.slice(0, 8)}`,
            ...(code === 'manager' && company === companyId
              ? { permissions: { create: [{ permissionId }] } }
              : {}),
          },
        });
        roles[`${company}:${code}`] = role;
      }
      for (const [id, company, role] of [
        [ownerId, companyId, roles[`${companyId}:owner`]],
        [managerId, companyId, roles[`${companyId}:manager`]],
        [cashierId, companyId, roles[`${companyId}:cashier`]],
      ]) {
        await prisma.user.create({
          data: {
            id,
            companyId: company,
            defaultBranchId: branchId,
            email: `${id}@example.invalid`,
            password: 'not-used-by-this-test',
            roles: { create: [{ roleId: role.id }] },
          },
        });
      }

      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
      );
      await app.listen(0, '127.0.0.1');
      serverStarted = true;
      const baseUrl = `http://127.0.0.1:${app.getHttpServer().address().port}`;
      const managerToken = accessToken({ userId: managerId, companyId, branchId, role: 'manager' });
      const ownerToken = accessToken({ userId: ownerId, companyId, branchId, role: 'owner' });
      const cashierToken = accessToken({ userId: cashierId, companyId, branchId, role: 'cashier' });
      const foreignToken = accessToken({
        userId: randomUUID(),
        companyId: foreignCompanyId,
        branchId: foreignBranchId,
        role: 'owner',
      });
      const managerHeaders = {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
      };
      const ownerHeaders = {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      };

      assert.equal((await fetch(`${baseUrl}/users`)).status, 401);
      assert.equal(
        (await fetch(`${baseUrl}/users`, { headers: { Authorization: `Bearer ${cashierToken}` } }))
          .status,
        403,
      );
      const managerUsersResponse = await fetch(`${baseUrl}/users`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      const managerUsers = await managerUsersResponse.json();
      assert.equal(managerUsersResponse.status, 200);
      assert.equal(managerUsers.length, 3);
      assert.ok(
        managerUsers.every((user) => user.companyId === companyId && !('password' in user)),
      );
      assert.equal(
        managerUsers.some((user) => user.companyId === foreignCompanyId),
        false,
      );

      const forbiddenElevation = await fetch(`${baseUrl}/users`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({
          email: `elevate-${randomUUID()}@example.invalid`,
          password: 'SafePassword123',
          roleCodes: ['owner'],
        }),
      });
      assert.equal(forbiddenElevation.status, 403);
      const forbiddenManagerElevation = await fetch(`${baseUrl}/users`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({
          email: `manager-elevate-${randomUUID()}@example.invalid`,
          password: 'SafePassword123',
          roleCodes: ['manager'],
        }),
      });
      assert.equal(forbiddenManagerElevation.status, 403);

      const crossTenantBranchUser = await fetch(`${baseUrl}/users`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({
          email: `cross-${randomUUID()}@example.invalid`,
          password: 'SafePassword123',
          defaultBranchId: foreignBranchId,
          roleCodes: ['cashier'],
        }),
      });
      assert.equal(crossTenantBranchUser.status, 404);

      const branchResponse = await fetch(`${baseUrl}/branches`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({ name: 'Second branch', businessType: 'grocery' }),
      });
      assert.equal(branchResponse.status, 201);
      const createdBranch = await branchResponse.json();
      createdBranchIds.push(createdBranch.id);
      assert.equal(createdBranch.companyId, companyId);
      const branchesResponse = await fetch(`${baseUrl}/branches`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      const branches = await branchesResponse.json();
      assert.equal(branches.length, 2);
      assert.ok(branches.every((branch) => branch.companyId === companyId));

      const createUserResponse = await fetch(`${baseUrl}/users`, {
        method: 'POST',
        headers: managerHeaders,
        body: JSON.stringify({
          email: `new-user-${randomUUID()}@example.invalid`,
          password: 'SafePassword123',
          firstName: 'New',
          lastName: 'Staff',
          defaultBranchId: createdBranch.id,
          roleCodes: ['cashier'],
        }),
      });
      assert.equal(createUserResponse.status, 201);
      const createdUser = await createUserResponse.json();
      createdUserIds.push(createdUser.id);
      assert.equal(createdUser.defaultBranchId, createdBranch.id);
      assert.equal(createdUser.roles[0].code, 'cashier');
      const storedUser = await prisma.user.findUniqueOrThrow({ where: { id: createdUser.id } });
      assert.notEqual(storedUser.password, 'SafePassword123');

      const updateResponse = await fetch(`${baseUrl}/users/${createdUser.id}`, {
        method: 'PATCH',
        headers: managerHeaders,
        body: JSON.stringify({ firstName: 'Updated', roleCodes: ['cashier'] }),
      });
      assert.equal(updateResponse.status, 200);
      assert.equal((await updateResponse.json()).firstName, 'Updated');

      const rolesResponse = await fetch(`${baseUrl}/roles`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      const ownRoles = await rolesResponse.json();
      assert.equal(rolesResponse.status, 200);
      assert.ok(ownRoles.every((role) => role.companyId === companyId));
      assert.ok(
        ownRoles
          .find((role) => role.code === 'manager')
          .permissions.some((p) => p.id === permissionId),
      );
      const permissionsResponse = await fetch(`${baseUrl}/permissions`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      assert.ok(
        (await permissionsResponse.json()).some((permission) => permission.id === permissionId),
      );

      const companyResponse = await fetch(`${baseUrl}/companies/current`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      });
      assert.equal((await companyResponse.json()).id, companyId);
      assert.equal(
        (
          await fetch(`${baseUrl}/companies/current`, {
            headers: { Authorization: `Bearer ${foreignToken}` },
          }).then((response) => response.json())
        ).id,
        foreignCompanyId,
      );
      const companyUpdate = await fetch(`${baseUrl}/companies/current`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ name: 'Updated integration company', businessType: 'grocery' }),
      });
      assert.equal(companyUpdate.status, 200);
      assert.equal((await companyUpdate.json()).name, 'Updated integration company');
      const lastOwnerDemotion = await fetch(`${baseUrl}/users/${ownerId}`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ roleCodes: ['cashier'] }),
      });
      assert.equal(lastOwnerDemotion.status, 409);
      assert.equal(
        (
          await fetch(`${baseUrl}/companies/current`, {
            method: 'PATCH',
            headers: managerHeaders,
            body: JSON.stringify({ name: 'Should not update' }),
          })
        ).status,
        403,
      );

      const foreignUsers = await fetch(`${baseUrl}/users`, {
        headers: { Authorization: `Bearer ${foreignToken}` },
      }).then((response) => response.json());
      assert.equal(foreignUsers.length, 0);

      const selfDelete = await fetch(`${baseUrl}/users/${ownerId}`, {
        method: 'DELETE',
        headers: ownerHeaders,
      });
      assert.equal(selfDelete.status, 403);
      const ownerDeleteByManager = await fetch(`${baseUrl}/users/${ownerId}`, {
        method: 'DELETE',
        headers: managerHeaders,
      });
      assert.equal(ownerDeleteByManager.status, 403);
      const deleteCreated = await fetch(`${baseUrl}/users/${createdUser.id}`, {
        method: 'DELETE',
        headers: managerHeaders,
      });
      assert.equal(deleteCreated.status, 200);
      assert.equal(await prisma.user.findUnique({ where: { id: createdUser.id } }), null);
      createdUserIds.splice(0, createdUserIds.length);
    } finally {
      if (serverStarted) await app.close();
      await purgeFiscal(prisma, [companyId, foreignCompanyId]);
      await prisma.userRole.deleteMany({
        where: { userId: { in: [ownerId, managerId, cashierId, ...createdUserIds] } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [ownerId, managerId, cashierId, ...createdUserIds] } },
      });
      await prisma.rolePermission.deleteMany({ where: { permissionId } });
      await prisma.role.deleteMany({ where: { companyId: { in: [companyId, foreignCompanyId] } } });
      await prisma.permission.deleteMany({ where: { id: permissionId } });
      await prisma.cashRegister.deleteMany({
        where: { companyId: { in: [companyId, foreignCompanyId] } },
      });
      await prisma.branch.deleteMany({
        where: { id: { in: [branchId, foreignBranchId, ...createdBranchIds] } },
      });
      await prisma.company.deleteMany({ where: { id: { in: [companyId, foreignCompanyId] } } });
      await prisma.$disconnect();
    }
  },
);
