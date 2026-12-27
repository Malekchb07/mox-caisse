const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const prisma = new PrismaClient();

const DEFAULT_DEMO_PASSWORD = 'Password123!';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD;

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

const DEMO_IDS = {
  openSession: '10000000-0000-4000-8000-000000000001',
  closedSession: '10000000-0000-4000-8000-000000000002',
  cashIn: '10000000-0000-4000-8000-000000000003',
  cashOut: '10000000-0000-4000-8000-000000000004',
  closedCashIn: '10000000-0000-4000-8000-000000000005',
  closedCashOut: '10000000-0000-4000-8000-000000000006',
  supplier: '10000000-0000-4000-8000-000000000007',
  receivedPurchase: '10000000-0000-4000-8000-000000000008',
  draftPurchase: '10000000-0000-4000-8000-000000000009',
  openOrder: '10000000-0000-4000-8000-000000000010',
  kitchenTicket: '10000000-0000-4000-8000-000000000011',
  kitchenSentHistory: '10000000-0000-4000-8000-000000000012',
  kitchenPreparingHistory: '10000000-0000-4000-8000-000000000013',
  kitchenReadyHistory: '10000000-0000-4000-8000-000000000014',
  outbox: '10000000-0000-4000-8000-000000000015',
  coffeeSale: '20000000-0000-4000-8000-000000000001',
  sandwichSale: '20000000-0000-4000-8000-000000000002',
  teaSale: '20000000-0000-4000-8000-000000000003',
  refundedSale: '20000000-0000-4000-8000-000000000004',
  closedCashSale: '20000000-0000-4000-8000-000000000005',
  coffeeSaleItem: '30000000-0000-4000-8000-000000000001',
  sandwichSaleItem: '30000000-0000-4000-8000-000000000002',
  teaSaleItem: '30000000-0000-4000-8000-000000000003',
  refundedSaleItem: '30000000-0000-4000-8000-000000000004',
  closedCashSaleItem: '30000000-0000-4000-8000-000000000005',
  coffeePayment: '40000000-0000-4000-8000-000000000001',
  sandwichPayment: '40000000-0000-4000-8000-000000000002',
  teaPayment: '40000000-0000-4000-8000-000000000003',
  refundedPayment: '40000000-0000-4000-8000-000000000004',
  closedCashPayment: '40000000-0000-4000-8000-000000000005',
  coffeeMovement: '50000000-0000-4000-8000-000000000001',
  sandwichMovement: '50000000-0000-4000-8000-000000000002',
  teaMovement: '50000000-0000-4000-8000-000000000003',
  refundedSaleMovement: '50000000-0000-4000-8000-000000000004',
  refundMovement: '50000000-0000-4000-8000-000000000005',
  closedCashSaleMovement: '50000000-0000-4000-8000-000000000006',
  receivedPurchaseMovement: '50000000-0000-4000-8000-000000000007',
  clientPhone: '+21620000001',
  tableLabel: 'T1',
};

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
        email: 'proprietaire@caisse.com',
        firstName: 'Malika',
        lastName: 'Propriétaire',
        role: { code: 'owner', name: 'Propriétaire', description: 'Administration complète' },
      },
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
      { name: 'Pommes (au kilo)', price: 4.2, barcode: '204', category: 'Fruits et légumes', stock: 25.5, unit: 'kg', taxRate: 0 },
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

async function seedCafeOperations(company, branch, users) {
  const owner = users.get('proprietaire@caisse.com');
  const manager = users.get('gerant@caisse.com');
  const client = await prisma.client.upsert({
    where: { companyId_phone: { companyId: company.id, phone: DEMO_IDS.clientPhone } },
    update: { name: 'Client Démonstration', email: 'client.demo@example.invalid' },
    create: {
      companyId: company.id,
      name: 'Client Démonstration',
      phone: DEMO_IDS.clientPhone,
      email: 'client.demo@example.invalid',
    },
  });
  const products = await prisma.product.findMany({
    where: { companyId: company.id, barcode: { in: ['001', '002', '003', '004', '005'] } },
  });
  const byBarcode = new Map(products.map((product) => [product.barcode, product]));
  const requiredBarcodes = ['001', '002', '003', '004', '005'];
  if (requiredBarcodes.some((barcode) => !byBarcode.has(barcode))) {
    throw new Error('Missing Café Medina products required by the demo data.');
  }

  const openSession = await prisma.cashRegisterSession.upsert({
    where: { id: DEMO_IDS.openSession },
    update: {
      companyId: company.id,
      branchId: branch.id,
      registerId: branch.id,
      openedById: manager.id,
      status: 'open',
      openingFloat: 100,
      closingCash: null,
      expectedCash: null,
      difference: null,
      closedAt: null,
    },
    create: {
      id: DEMO_IDS.openSession,
      companyId: company.id,
      branchId: branch.id,
      registerId: branch.id,
      openedById: manager.id,
      status: 'open',
      openingFloat: 100,
    },
  });
  const closedSession = await prisma.cashRegisterSession.upsert({
    where: { id: DEMO_IDS.closedSession },
    update: {
      companyId: company.id,
      branchId: branch.id,
      registerId: branch.id,
      openedById: manager.id,
      status: 'closed',
      openingFloat: 80,
      closingCash: 88,
      expectedCash: 88.5,
      difference: -0.5,
      closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    },
    create: {
      id: DEMO_IDS.closedSession,
      companyId: company.id,
      branchId: branch.id,
      registerId: branch.id,
      openedById: manager.id,
      status: 'closed',
      openingFloat: 80,
      closingCash: 88,
      expectedCash: 88.5,
      difference: -0.5,
      closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    },
  });

  const sales = [
    {
      id: DEMO_IDS.coffeeSale,
      itemId: DEMO_IDS.coffeeSaleItem,
      paymentId: DEMO_IDS.coffeePayment,
      movementId: DEMO_IDS.coffeeMovement,
      product: byBarcode.get('001'),
      quantity: 2,
      method: 'cash',
      paymentStatus: 'approved',
      amountReceived: 10,
      change: 1,
      cashSessionId: openSession.id,
      status: 'completed',
    },
    {
      id: DEMO_IDS.sandwichSale,
      itemId: DEMO_IDS.sandwichSaleItem,
      paymentId: DEMO_IDS.sandwichPayment,
      movementId: DEMO_IDS.sandwichMovement,
      product: byBarcode.get('003'),
      quantity: 1,
      method: 'card',
      paymentStatus: 'approved',
      status: 'completed',
    },
    {
      id: DEMO_IDS.teaSale,
      itemId: DEMO_IDS.teaSaleItem,
      paymentId: DEMO_IDS.teaPayment,
      movementId: DEMO_IDS.teaMovement,
      product: byBarcode.get('005'),
      quantity: 2,
      method: 'mobile',
      paymentStatus: 'approved',
      status: 'completed',
    },
    {
      id: DEMO_IDS.refundedSale,
      itemId: DEMO_IDS.refundedSaleItem,
      paymentId: DEMO_IDS.refundedPayment,
      movementId: DEMO_IDS.refundedSaleMovement,
      product: byBarcode.get('004'),
      quantity: 1,
      method: 'cash',
      paymentStatus: 'refunded',
      amountReceived: 2,
      change: 0,
      status: 'completed',
      refund: true,
    },
    {
      id: DEMO_IDS.closedCashSale,
      itemId: DEMO_IDS.closedCashSaleItem,
      paymentId: DEMO_IDS.closedCashPayment,
      movementId: DEMO_IDS.closedCashSaleMovement,
      product: byBarcode.get('005'),
      quantity: 1,
      method: 'cash',
      paymentStatus: 'approved',
      amountReceived: 4,
      change: 0.5,
      cashSessionId: closedSession.id,
      status: 'completed',
    },
  ];

  for (const [index, sale] of sales.entries()) {
    const amount = sale.product.price * sale.quantity;
    await prisma.sale.upsert({
      where: { id: sale.id },
      update: {
        companyId: company.id,
        branchId: branch.id,
        customerName: client.name,
        customerId: client.id,
        subtotal: amount,
        discount: 0,
        amount,
        currency: 'TND',
        paymentMethod: sale.method,
        amountReceived: sale.amountReceived ?? null,
        change: sale.change ?? null,
        status: sale.status,
      },
      create: {
        id: sale.id,
        companyId: company.id,
        branchId: branch.id,
        customerName: client.name,
        customerId: client.id,
        subtotal: amount,
        discount: 0,
        amount,
        currency: 'TND',
        paymentMethod: sale.method,
        amountReceived: sale.amountReceived ?? null,
        change: sale.change ?? null,
        status: sale.status,
        createdAt: new Date(Date.now() - index * 60 * 60 * 1000),
      },
    });
    await prisma.saleItem.upsert({
      where: { id: sale.itemId },
      update: {
        saleId: sale.id,
        productId: sale.product.id,
        productName: sale.product.name,
        unitPrice: sale.product.price,
        quantity: sale.quantity,
        lineTotal: amount,
        stockTrackedAtSale: true,
      },
      create: {
        id: sale.itemId,
        saleId: sale.id,
        productId: sale.product.id,
        productName: sale.product.name,
        unitPrice: sale.product.price,
        quantity: sale.quantity,
        lineTotal: amount,
        stockTrackedAtSale: true,
      },
    });
    await prisma.payment.upsert({
      where: { id: sale.paymentId },
      update: {
        saleId: sale.id,
        companyId: company.id,
        branchId: branch.id,
        amount,
        method: sale.method,
        status: sale.paymentStatus,
        cashSessionId: sale.cashSessionId ?? null,
      },
      create: {
        id: sale.paymentId,
        saleId: sale.id,
        companyId: company.id,
        branchId: branch.id,
        amount,
        method: sale.method,
        status: sale.paymentStatus,
        cashSessionId: sale.cashSessionId ?? null,
      },
    });
    await prisma.stockMovement.upsert({
      where: { id: sale.movementId },
      update: {
        companyId: company.id,
        productId: sale.product.id,
        productName: sale.product.name,
        saleId: sale.id,
        userId: manager.id,
        quantityDelta: -sale.quantity,
        reason: 'sale',
        note: 'Vente de démonstration',
      },
      create: {
        id: sale.movementId,
        companyId: company.id,
        productId: sale.product.id,
        productName: sale.product.name,
        saleId: sale.id,
        userId: manager.id,
        quantityDelta: -sale.quantity,
        reason: 'sale',
        note: 'Vente de démonstration',
      },
    });
    if (sale.refund) {
      await prisma.refund.upsert({
        where: { saleId: sale.id },
        update: {
          companyId: company.id,
          branchId: branch.id,
          amount,
          reason: 'Remboursement de démonstration',
          userId: manager.id,
        },
        create: {
          saleId: sale.id,
          companyId: company.id,
          branchId: branch.id,
          amount,
          reason: 'Remboursement de démonstration',
          userId: manager.id,
        },
      });
    }
  }

  await prisma.stockMovement.upsert({
    where: { id: DEMO_IDS.refundMovement },
    update: {
      companyId: company.id,
      productId: byBarcode.get('004').id,
      productName: byBarcode.get('004').name,
      userId: manager.id,
      quantityDelta: 1,
      reason: 'return',
      note: 'Retour lié au remboursement de démonstration',
    },
    create: {
      id: DEMO_IDS.refundMovement,
      companyId: company.id,
      productId: byBarcode.get('004').id,
      productName: byBarcode.get('004').name,
      userId: manager.id,
      quantityDelta: 1,
      reason: 'return',
      note: 'Retour lié au remboursement de démonstration',
    },
  });

  for (const [id, sessionId, type, amount, reason] of [
    [DEMO_IDS.cashIn, openSession.id, 'cash_in', 20, 'Apport de monnaie'],
    [DEMO_IDS.cashOut, openSession.id, 'cash_out', 5, 'Petite dépense'],
    [DEMO_IDS.closedCashIn, closedSession.id, 'cash_in', 10, 'Fond complémentaire'],
    [DEMO_IDS.closedCashOut, closedSession.id, 'cash_out', 5, 'Achat urgent'],
  ]) {
    await prisma.cashMovement.upsert({
      where: { id },
      update: { sessionId, userId: manager.id, type, amount, reason },
      create: { id, sessionId, userId: manager.id, type, amount, reason },
    });
  }

  const supplier = await prisma.supplier.upsert({
    where: { companyId_name: { companyId: company.id, name: 'Fournisseur Démo' } },
    update: {
      phone: '+21671000000',
      email: 'fournisseur@example.invalid',
      address: 'Tunis',
    },
    create: {
      id: DEMO_IDS.supplier,
      companyId: company.id,
      name: 'Fournisseur Démo',
      phone: '+21671000000',
      email: 'fournisseur@example.invalid',
      address: 'Tunis',
    },
  });

  const purchaseItems = [
    {
      purchaseId: DEMO_IDS.receivedPurchase,
      itemId: '60000000-0000-4000-8000-000000000001',
      product: byBarcode.get('002'),
      quantity: 5,
      unitCost: 2.1,
    },
    {
      purchaseId: DEMO_IDS.draftPurchase,
      itemId: '60000000-0000-4000-8000-000000000002',
      product: byBarcode.get('003'),
      quantity: 3,
      unitCost: 4.2,
    },
  ];
  for (const [index, status] of ['received', 'draft'].entries()) {
    const purchaseId = index === 0 ? DEMO_IDS.receivedPurchase : DEMO_IDS.draftPurchase;
    const item = purchaseItems[index];
    const totalAmount = item.quantity * item.unitCost;
    await prisma.purchase.upsert({
      where: { id: purchaseId },
      update: {
        companyId: company.id,
        branchId: branch.id,
        supplierId: supplier.id,
        createdById: manager.id,
        receivedById: status === 'received' ? manager.id : null,
        status,
        totalAmount,
        receivedAt: status === 'received' ? new Date(Date.now() - 2 * 60 * 60 * 1000) : null,
      },
      create: {
        id: purchaseId,
        companyId: company.id,
        branchId: branch.id,
        supplierId: supplier.id,
        createdById: manager.id,
        receivedById: status === 'received' ? manager.id : null,
        status,
        totalAmount,
        receivedAt: status === 'received' ? new Date(Date.now() - 2 * 60 * 60 * 1000) : null,
      },
    });
    await prisma.purchaseItem.upsert({
      where: { id: item.itemId },
      update: {
        purchaseId,
        productId: item.product.id,
        productName: item.product.name,
        quantity: item.quantity,
        unitCost: item.unitCost,
        lineTotal: totalAmount,
      },
      create: {
        id: item.itemId,
        purchaseId,
        productId: item.product.id,
        productName: item.product.name,
        quantity: item.quantity,
        unitCost: item.unitCost,
        lineTotal: totalAmount,
      },
    });
  }
  await prisma.stockMovement.upsert({
    where: { id: DEMO_IDS.receivedPurchaseMovement },
    update: {
      companyId: company.id,
      productId: byBarcode.get('002').id,
      productName: byBarcode.get('002').name,
      purchaseId: DEMO_IDS.receivedPurchase,
      userId: manager.id,
      quantityDelta: 5,
      reason: 'purchase',
      note: 'Réception achat de démonstration',
    },
    create: {
      id: DEMO_IDS.receivedPurchaseMovement,
      companyId: company.id,
      productId: byBarcode.get('002').id,
      productName: byBarcode.get('002').name,
      purchaseId: DEMO_IDS.receivedPurchase,
      userId: manager.id,
      quantityDelta: 5,
      reason: 'purchase',
      note: 'Réception achat de démonstration',
    },
  });

  const tables = [
    { label: 'T1', seats: 2 },
    { label: 'T2', seats: 2 },
    { label: 'T3', seats: 4 },
    { label: 'T4', seats: 4 },
    { label: 'T5', seats: 4 },
    { label: 'T6', seats: 6 },
    { label: 'Terrasse 1', seats: 4 },
    { label: 'Terrasse 2', seats: 4 },
  ];
  await prisma.diningTable.createMany({
    data: tables.map((table) => ({ ...table, companyId: company.id, branchId: branch.id })),
    skipDuplicates: true,
  });
  const table = await prisma.diningTable.findUnique({
    where: { branchId_label: { branchId: branch.id, label: DEMO_IDS.tableLabel } },
  });
  const order = await prisma.hospitalityOrder.upsert({
    where: { id: DEMO_IDS.openOrder },
    update: {
      companyId: company.id,
      branchId: branch.id,
      tableId: table.id,
      openedById: manager.id,
      status: 'open',
      saleId: null,
      closedAt: null,
    },
    create: {
      id: DEMO_IDS.openOrder,
      companyId: company.id,
      branchId: branch.id,
      tableId: table.id,
      openedById: manager.id,
      status: 'open',
    },
  });
  await prisma.diningTable.update({
    where: { id: table.id },
    data: { activeOrderId: order.id },
  });
  const orderItemId = '70000000-0000-4000-8000-000000000001';
  await prisma.hospitalityOrderItem.upsert({
    where: { id: orderItemId },
    update: {
      orderId: order.id,
      productId: byBarcode.get('001').id,
      productName: byBarcode.get('001').name,
      unitPrice: byBarcode.get('001').price,
      quantity: 2,
      sentQuantity: 2,
    },
    create: {
      id: orderItemId,
      orderId: order.id,
      productId: byBarcode.get('001').id,
      productName: byBarcode.get('001').name,
      unitPrice: byBarcode.get('001').price,
      quantity: 2,
      sentQuantity: 2,
    },
  });
  await prisma.kitchenTicket.upsert({
    where: { id: DEMO_IDS.kitchenTicket },
    update: { companyId: company.id, branchId: branch.id, orderId: order.id, status: 'ready' },
    create: {
      id: DEMO_IDS.kitchenTicket,
      companyId: company.id,
      branchId: branch.id,
      orderId: order.id,
      status: 'ready',
    },
  });
  const ticketItemId = '80000000-0000-4000-8000-000000000001';
  await prisma.kitchenTicketItem.upsert({
    where: { id: ticketItemId },
    update: {
      ticketId: DEMO_IDS.kitchenTicket,
      productId: byBarcode.get('001').id,
      productName: byBarcode.get('001').name,
      unitPrice: byBarcode.get('001').price,
      quantity: 2,
    },
    create: {
      id: ticketItemId,
      ticketId: DEMO_IDS.kitchenTicket,
      productId: byBarcode.get('001').id,
      productName: byBarcode.get('001').name,
      unitPrice: byBarcode.get('001').price,
      quantity: 2,
    },
  });
  for (const [id, fromStatus, toStatus, hourOffset] of [
    [DEMO_IDS.kitchenSentHistory, null, 'sent', 3],
    [DEMO_IDS.kitchenPreparingHistory, 'sent', 'preparing', 2],
    [DEMO_IDS.kitchenReadyHistory, 'preparing', 'ready', 1],
  ]) {
    await prisma.kitchenTicketStatusHistory.upsert({
      where: { id },
      update: {
        ticketId: DEMO_IDS.kitchenTicket,
        fromStatus,
        toStatus,
        userId: manager.id,
      },
      create: {
        id,
        ticketId: DEMO_IDS.kitchenTicket,
        fromStatus,
        toStatus,
        userId: manager.id,
        createdAt: new Date(Date.now() - hourOffset * 60 * 60 * 1000),
      },
    });
  }

  const stockDeltas = new Map([
    ['001', -2],
    ['002', 5],
    ['003', -1],
    ['005', -3],
  ]);
  for (const product of products) {
    const baseStock = TENANTS[0].products.find((item) => item.barcode === product.barcode).stock;
    await prisma.product.update({
      where: { id: product.id },
      data: { stock: baseStock + (stockDeltas.get(product.barcode) ?? 0) },
    });
  }

  await prisma.syncOutbox.upsert({
    where: { id: DEMO_IDS.outbox },
    update: {
      entityType: 'sale',
      entityId: DEMO_IDS.coffeeSale,
      eventType: 'payment.created',
      payload: {
        saleId: DEMO_IDS.coffeeSale,
        companyId: company.id,
        branchId: branch.id,
        amount: 9,
        method: 'cash',
      },
      status: 'pending',
      attempts: 0,
    },
    create: {
      id: DEMO_IDS.outbox,
      entityType: 'sale',
      entityId: DEMO_IDS.coffeeSale,
      eventType: 'payment.created',
      payload: {
        saleId: DEMO_IDS.coffeeSale,
        companyId: company.id,
        branchId: branch.id,
        amount: 9,
        method: 'cash',
      },
      status: 'pending',
      attempts: 0,
    },
  });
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

    // Identité fiscale de démonstration (fictive) : renseignée seulement si absente,
    // pour ne jamais écraser les données réelles saisies par le commerçant.
    const demoIdentity = {
      legalName: company.legalName ?? `${tenant.name} SARL (démo)`,
      tradeName: company.tradeName ?? tenant.name,
      taxId: company.taxId ?? `${String(TENANTS.indexOf(tenant) + 1).padStart(7, '0')}/A/M/000`,
      address: company.address ?? 'Tunis, Tunisie (adresse de démonstration)',
    };
    company = await prisma.company.update({ where: { id: company.id }, data: demoIdentity });

    let branch = await prisma.branch.findFirst({
      where: { companyId: company.id, name: tenant.branchName },
    });
    if (!branch) {
      branch = await prisma.branch.create({
        data: {
          companyId: company.id,
          name: tenant.branchName,
          businessType: tenant.businessType,
        },
      });
    } else {
      branch = await prisma.branch.update({
        where: { id: branch.id },
        data: { businessType: tenant.businessType },
      });
    }
    // Caisse principale de l'établissement (même identifiant que lui, comme au
    // démarrage du serveur) : tiroirs et journaux fiscaux y sont rattachés.
    await prisma.cashRegister.upsert({
      where: { id: branch.id },
      update: {},
      create: {
        id: branch.id,
        companyId: company.id,
        branchId: branch.id,
        code: branch.cashRegisterId?.trim() || 'CAISSE-1',
        name: 'Caisse principale',
        fiscalModuleId: branch.fiscalModuleId,
      },
    });

    let stockAuditUserId;
    const users = new Map();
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
      users.set(staff.email, user);
      if (!stockAuditUserId || ['manager', 'owner'].includes(staff.role.code)) {
        stockAuditUserId = user.id;
      }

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
      await prisma.$transaction(async (tx) => {
        const existing = await tx.product.findUnique({
          where: { companyId_barcode: { companyId: company.id, barcode: product.barcode } },
        });
        if (!existing) {
          const created = await tx.product.create({
            data: { ...product, companyId: company.id },
          });
          if (typeof created.stock === 'number') {
            await tx.stockMovement.create({
              data: {
                companyId: company.id,
                productId: created.id,
                productName: created.name,
                quantityDelta: created.stock,
                reason: 'entry',
                note: 'Stock initial des données de démonstration',
                userId: stockAuditUserId,
              },
            });
          }
          return;
        }

        const updated = await tx.product.update({
          where: { id: existing.id },
          data: {
            name: product.name,
            price: product.price,
            category: product.category,
            stock: product.stock,
          },
        });
        if (existing.stock !== updated.stock && updated.stock !== null) {
          await tx.stockMovement.create({
            data: {
              companyId: company.id,
              productId: updated.id,
              productName: updated.name,
              quantityDelta: updated.stock - (existing.stock ?? 0),
              reason: existing.stock === null ? 'entry' : 'correction',
              note: 'Mise à jour des données de démonstration',
              userId: stockAuditUserId,
            },
          });
        }
      });
    }

    if (tenant.code === 'cafe-medina') {
      await seedCafeOperations(company, branch, users);
    }
  }

  // Le stock de démonstration vient d'être remis à zéro : les niveaux par dépôt
  // sont recréés par le serveur à partir du total de chaque article.
  await prisma.stockLevel.deleteMany({
    where: { product: { company: { name: { in: TENANTS.map((tenant) => tenant.name) } } } },
  });

  const legacyCompany = await prisma.company.findFirst({ where: { name: 'Caisse Demo' } });
  if (legacyCompany) {
    await prisma.company.update({
      where: { id: legacyCompany.id },
      data: { businessType: 'grocery' },
    });
  }

  console.log(
    'Seeded demo workspaces and CRUD samples for sales, stock, hospitality, cash and procurement',
  );
  console.log(
    DEMO_PASSWORD === DEFAULT_DEMO_PASSWORD
      ? `Mot de passe démo: ${DEMO_PASSWORD}`
      : 'Mot de passe démo: valeur de DEMO_PASSWORD',
  );
  console.log('proprietaire@caisse.com → Café / administration complète');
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
