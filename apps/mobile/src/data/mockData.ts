import type { Client, DiningTable, PaymentMethod, Product, SaleRecord } from '../types';

export const seedProducts: Product[] = [
  { id: 1, name: 'Café', price: 4.5, barcode: '001', category: 'Boissons', stock: 42 },
  { id: 2, name: 'Croissant', price: 3.2, barcode: '002', category: 'Pâtisserie', stock: 18 },
  { id: 3, name: 'Sandwich', price: 8.0, barcode: '003', category: 'Salé', stock: 10 },
  { id: 4, name: 'Eau 50cl', price: 2.0, barcode: '004', category: 'Boissons', stock: 60 },
  { id: 5, name: 'Thé à la menthe', price: 3.5, barcode: '005', category: 'Boissons', stock: 35 },
  { id: 6, name: 'Jus d’orange', price: 5.5, barcode: '006', category: 'Boissons', stock: 4 },
  {
    id: 7,
    name: 'Pain au chocolat',
    price: 3.5,
    barcode: '007',
    category: 'Pâtisserie',
    stock: 14,
  },
  { id: 8, name: 'Makroudh', price: 2.5, barcode: '008', category: 'Pâtisserie', stock: 25 },
  { id: 9, name: 'Brik à l’œuf', price: 6.0, barcode: '009', category: 'Salé', stock: 12 },
  { id: 10, name: 'Salade tunisienne', price: 9.0, barcode: '010', category: 'Salé', stock: 0 },
];

const at = (daysAgo: number, hour: number, minute: number) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d;
};

const makeSale = (
  id: number,
  customer: string,
  clientId: number | undefined,
  lines: Array<[productId: number, qty: number]>,
  paymentMethod: PaymentMethod,
  when: Date,
): SaleRecord => {
  const items = lines.map(([productId, qty]) => {
    const product = seedProducts.find((p) => p.id === productId)!;
    return { productId, name: product.name, price: product.price, qty };
  });
  const total = Math.round(items.reduce((sum, i) => sum + i.price * i.qty, 0) * 100) / 100;
  return {
    id,
    customer,
    clientId,
    items,
    subtotal: total,
    total,
    paymentMethod,
    date: when.toISOString(),
    time: when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    status: 'completed',
    synced: true,
  };
};

export const seedHistory: SaleRecord[] = [
  makeSale(
    101,
    'Client A',
    1,
    [
      [1, 1],
      [3, 1],
    ],
    'Cash',
    at(0, 9, 15),
  ),
  makeSale(102, 'Client B', 2, [[3, 1]], 'Carte', at(0, 10, 40)),
  makeSale(
    103,
    'Client comptoir',
    undefined,
    [
      [1, 2],
      [2, 2],
    ],
    'Cash',
    at(0, 11, 5),
  ),
  makeSale(
    104,
    'Client C',
    3,
    [
      [5, 2],
      [8, 3],
    ],
    'Mobile',
    at(1, 15, 30),
  ),
  makeSale(
    105,
    'Client comptoir',
    undefined,
    [
      [9, 1],
      [4, 1],
    ],
    'Carte',
    at(1, 12, 20),
  ),
  makeSale(
    106,
    'Client A',
    1,
    [
      [7, 2],
      [1, 2],
    ],
    'Cash',
    at(2, 8, 45),
  ),
  makeSale(
    107,
    'Client comptoir',
    undefined,
    [
      [3, 2],
      [6, 1],
    ],
    'Carte',
    at(4, 13, 10),
  ),
  makeSale(
    108,
    'Client B',
    2,
    [
      [2, 3],
      [5, 1],
    ],
    'Cash',
    at(8, 9, 50),
  ),
].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

const spentBy = (clientId: number) =>
  Math.round(
    seedHistory.filter((s) => s.clientId === clientId).reduce((sum, s) => sum + s.total, 0) * 100,
  ) / 100;

export const seedClients: Client[] = [
  {
    id: 1,
    name: 'Client A',
    phone: '+216 20 123 456',
    email: 'client.a@example.com',
    totalSpent: spentBy(1),
  },
  { id: 2, name: 'Client B', phone: '+216 22 654 321', totalSpent: spentBy(2) },
  { id: 3, name: 'Client C', phone: '+216 98 111 222', totalSpent: spentBy(3) },
];

export const seedTables: DiningTable[] = [
  { id: 1, label: 'T1', seats: 2, status: 'free' },
  { id: 2, label: 'T2', seats: 2, status: 'free' },
  { id: 3, label: 'T3', seats: 4, status: 'free' },
  { id: 4, label: 'T4', seats: 4, status: 'free' },
  { id: 5, label: 'T5', seats: 4, status: 'free' },
  { id: 6, label: 'T6', seats: 6, status: 'free' },
  { id: 7, label: 'Terrasse 1', seats: 4, status: 'free' },
  { id: 8, label: 'Terrasse 2', seats: 4, status: 'free' },
];
