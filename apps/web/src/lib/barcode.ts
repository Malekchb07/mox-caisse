/** Code-barres prêt à dessiner : suite de modules, 1 pour une barre et 0 pour un blanc. */
export type Barcode = { modules: string; quiet: number };

const EAN_L = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];
const EAN_PARITY = [
  'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL',
];
const invert = (bits: string) => [...bits].map((bit) => (bit === '1' ? '0' : '1')).join('');
const reverse = (bits: string) => [...bits].reverse().join('');
const right = (digit: number) => invert(EAN_L[digit]!);

export function eanCheckDigit(body: string): number {
  const sum = [...body]
    .reverse()
    .reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

function ean(code: string): string | null {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return null;
  if (eanCheckDigit(code.slice(0, -1)) !== Number(code.at(-1))) return null;
  const digits = [...code.padStart(code.length === 12 ? 13 : code.length, '0')].map(Number);
  if (digits.length === 8) {
    const left = digits.slice(0, 4).map((digit) => EAN_L[digit]).join('');
    return `101${left}01010${digits.slice(4).map(right).join('')}101`;
  }
  const parity = EAN_PARITY[digits[0]!]!;
  const left = digits
    .slice(1, 7)
    .map((digit, index) => (parity[index] === 'L' ? EAN_L[digit]! : reverse(right(digit))))
    .join('');
  return `101${left}01010${digits.slice(7).map(right).join('')}101`;
}

/** Largeurs des barres et blancs de Code 128, valeurs 0 à 105 puis arrêt. */
const CODE_128 = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 ' +
  '122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 ' +
  '321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 ' +
  '211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 ' +
  '213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 ' +
  '121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 ' +
  '241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 ' +
  '412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 ' +
  '211214 211232 2331112'
).split(' ');
const START_B = 104;
const START_C = 105;
const STOP = 106;

function code128(text: string): string | null {
  if (!/^[\x20-\x7e]+$/.test(text)) return null;
  // Le jeu C, deux chiffres par symbole, donne des barres plus larges donc plus lisibles.
  const digitsOnly = /^(\d\d)+$/.test(text);
  const values = digitsOnly
    ? [START_C, ...text.match(/\d\d/g)!.map(Number)]
    : [START_B, ...[...text].map((char) => char.charCodeAt(0) - 32)];
  const check = values.reduce((sum, value, index) => sum + value * Math.max(1, index), 0) % 103;
  return [...values, check, STOP]
    .map((value) =>
      [...CODE_128[value]!].map((width, index) => (index % 2 ? '0' : '1').repeat(Number(width))).join(''),
    )
    .join('');
}

/** EAN pour un code valide, Code 128 sinon ; null si le code ne peut pas être imprimé. */
export function encodeBarcode(code: string): Barcode | null {
  const european = ean(code);
  if (european) return { modules: european, quiet: 11 };
  const modules = code.length <= 30 ? code128(code) : null;
  return modules ? { modules, quiet: 10 } : null;
}

/** Barres regroupées, en modules depuis le début de la zone blanche. */
export function barcodeBars({ modules, quiet }: Barcode): Array<{ x: number; width: number }> {
  return [...modules.matchAll(/1+/g)].map((match) => ({
    x: quiet + match.index,
    width: match[0].length,
  }));
}
