import type { ProductUnit } from '@prisma/client';

export const CSV_HEADERS = [
  'Code-barres',
  'Nom',
  'Famille',
  'Unité',
  'Prix TTC',
  'TVA',
  'Prix achat HT',
  'Stock',
  'Seuil alerte',
] as const;

const UNIT_LABELS: Record<ProductUnit, string> = {
  piece: 'pièce',
  kg: 'kg',
  litre: 'litre',
  metre: 'mètre',
};

export type CsvProduct = {
  line: number;
  barcode: string;
  name: string;
  category: string | null;
  unit: ProductUnit;
  price: number;
  taxRate: number;
  purchasePrice: number | null;
  stock: number | null;
  lowStockThreshold: number;
};

export type CsvError = { line: number; message: string };

const normalize = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

function quote(value: string): string {
  return /[";\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Une cellule qui commence comme une formule serait exécutée par Excel. */
function text(value: string): string {
  return quote(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
}

const decimal = (value: number | null) => (value === null ? '' : String(value).replace('.', ','));

/** CSV lisible par Excel en français : point-virgule, virgule décimale et BOM. */
export function toProductsCsv(products: Array<Omit<CsvProduct, 'line'>>): string {
  const rows = products.map((product) =>
    [
      // ="001" : Excel garde les zéros de tête et les 13 chiffres d'un code EAN.
      quote(`="${product.barcode.replace(/"/g, '""')}"`),
      text(product.name),
      text(product.category ?? ''),
      UNIT_LABELS[product.unit],
      decimal(product.price),
      decimal(product.taxRate),
      decimal(product.purchasePrice),
      decimal(product.stock),
      decimal(product.lowStockThreshold),
    ].join(';'),
  );
  return `\ufeff${[CSV_HEADERS.join(';'), ...rows].join('\r\n')}\r\n`;
}

/** Excel enregistre souvent en Windows-1252 plutôt qu'en UTF-8. */
export function decodeCsv(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

function parseRows(content: string): Array<{ line: number; cells: string[] }> {
  const source = content.replace(/^\ufeff/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const separator = [';', '\t', ','].reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best,
  );
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== '')) rows.push({ line: rowLine, cells });
    cells = [];
    cell = '';
  };
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '\n') line += 1;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) {
      cells.push(cell);
      cell = '';
    } else if (char === '\n') {
      endRow();
      rowLine = line;
    } else if (char !== '\r') cell += char;
  }
  endRow();
  return rows;
}

export function parseProductsCsv(content: string): { products: CsvProduct[]; errors: CsvError[] } {
  const [header, ...rows] = parseRows(content);
  const errors: CsvError[] = [];
  if (!header) return { products: [], errors: [{ line: 1, message: 'Le fichier est vide.' }] };
  const columns = new Map(header.cells.map((name, index) => [normalize(name), index]));
  const missing = ['Code-barres', 'Nom', 'Prix TTC'].filter((name) => !columns.has(normalize(name)));
  if (missing.length > 0) {
    return {
      products: [],
      errors: [{ line: 1, message: `Colonne(s) absente(s) : ${missing.join(', ')}.` }],
    };
  }

  const units = new Map<string, ProductUnit>([
    ['', 'piece'],
    ['piece', 'piece'],
    ['pcs', 'piece'],
    ['kg', 'kg'],
    ['litre', 'litre'],
    ['l', 'litre'],
    ['metre', 'metre'],
    ['m', 'metre'],
  ]);
  const seen = new Map<string, number>();
  const products: CsvProduct[] = [];

  for (const row of rows) {
    const fail = (message: string) => errors.push({ line: row.line, message });
    const before = errors.length;
    const read = (name: string) => {
      const value = (row.cells[columns.get(normalize(name)) ?? -1] ?? '').trim();
      const formula = /^="(.*)"$/.exec(value);
      return (formula ? formula[1]!.replace(/""/g, '"') : value).replace(/^'(?=[=+\-@])/, '').trim();
    };
    const number = (name: string, fallback: number | null, minimum: number) => {
      const raw = read(name).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.').replace(/%$/, '');
      if (raw === '') return fallback;
      const value = /^-?\d+(\.\d{1,3})?$/.test(raw) ? Number(raw) : Number.NaN;
      if (Number.isNaN(value) || value < minimum) {
        fail(`${name} invalide : « ${read(name)} ».`);
        return fallback;
      }
      return value;
    };

    const barcode = read('Code-barres');
    const name = read('Nom');
    const unit = units.get(normalize(read('Unité')));
    if (!barcode) fail('Code-barres absent.');
    else if (/^\d+([.,]\d+)?E\+\d+$/i.test(barcode)) {
      fail('Code-barres abîmé par Excel : mettez la colonne au format Texte.');
    } else if (seen.has(barcode)) fail(`Code-barres déjà présent ligne ${seen.get(barcode)}.`);
    else seen.set(barcode, row.line);
    if (!name) fail('Nom absent.');
    if (name.length > 200) fail('Nom trop long (200 caractères maximum).');
    if (!unit) fail(`Unité inconnue : « ${read('Unité')} » (pièce, kg, litre ou mètre).`);
    const price = number('Prix TTC', null, 0.001);
    if (price === null && errors.length === before) fail('Prix TTC absent.');
    const taxRate = number('TVA', 19, 0)!;
    if (![0, 7, 13, 19].includes(taxRate)) fail('TVA invalide : 0, 7, 13 ou 19.');
    const purchasePrice = number('Prix achat HT', null, 0);
    const stock = number('Stock', null, 0);
    const lowStockThreshold = number('Seuil alerte', 5, 0)!;
    if (unit === 'piece' && stock !== null && !Number.isInteger(stock)) {
      fail('Le stock d’un article à la pièce doit être entier.');
    }
    if (errors.length === before) {
      products.push({
        line: row.line,
        barcode,
        name,
        category: read('Famille') || null,
        unit: unit!,
        price: price!,
        taxRate,
        purchasePrice,
        stock,
        lowStockThreshold,
      });
    }
  }
  if (rows.length === 0) errors.push({ line: 2, message: 'Aucun article dans le fichier.' });
  return { products, errors };
}
