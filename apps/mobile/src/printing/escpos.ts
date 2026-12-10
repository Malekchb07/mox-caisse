/**
 * Encodage ESC/POS local (imprimantes thermiques compatibles Epson), utilisé
 * pour le ticket de test et les tickets provisoires hors ligne. Les tickets
 * fiscaux sont rendus par le serveur (GET /fiscal/records/:id/escpos).
 */
const ESC = 0x1b;
const GS = 0x1d;

/** Encode en page de codes WPC1252 (ESC t 16) ; les caractères absents deviennent « ? ». */
export function encodeText(text: string): number[] {
  const normalized = text
    .replace(/[’‘]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...');
  const bytes: number[] = [];
  for (const char of normalized) {
    const code = char.codePointAt(0) ?? 63;
    if (code === 0x20ac) bytes.push(0x80);
    else bytes.push(code <= 0xff ? code : 63);
  }
  return bytes;
}

function qrCommands(data: string): number[] {
  const payload = Array.from(new TextEncoderLite().encode(data));
  const length = payload.length + 3;
  return [
    GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x05,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31,
    GS, 0x28, 0x6b, length & 0xff, (length >> 8) & 0xff, 0x31, 0x50, 0x30,
    ...payload,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30,
  ];
}

/** Encodeur UTF-8 minimal (TextEncoder n'existe pas sur tous les moteurs JS). */
class TextEncoderLite {
  encode(value: string): Uint8Array {
    const out: number[] = [];
    for (const char of value) {
      let code = char.codePointAt(0) ?? 63;
      if (code < 0x80) out.push(code);
      else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      else if (code < 0x10000) {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      } else {
        out.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 63),
          0x80 | ((code >> 6) & 63),
          0x80 | (code & 63),
        );
      }
    }
    return Uint8Array.from(out);
  }
}

export function buildEscPos(lines: string[], qrPayload?: string): Uint8Array {
  return Uint8Array.from([
    ESC, 0x40,
    ESC, 0x74, 0x10,
    ...encodeText(`${lines.join('\n')}\n`),
    ...(qrPayload ? [ESC, 0x61, 0x01, ...qrCommands(qrPayload), ESC, 0x61, 0x00] : []),
    ESC, 0x64, 0x04,
    GS, 0x56, 0x42, 0x00,
  ]);
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = index + 1 < bytes.length ? bytes[index + 1] : 0;
    const c = index + 2 < bytes.length ? bytes[index + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64[(triple >> 18) & 63] + BASE64[(triple >> 12) & 63];
    out += index + 1 < bytes.length ? BASE64[(triple >> 6) & 63] : '=';
    out += index + 2 < bytes.length ? BASE64[triple & 63] : '=';
  }
  return out;
}

/** Ticket de test : vérifie l'encodage des accents, la coupe et le QR code. */
export function buildTestTicket(width: 32 | 48, printerName: string): Uint8Array {
  const separator = '-'.repeat(width);
  return buildEscPos(
    [
      'TEST D’IMPRESSION',
      separator,
      `Imprimante : ${printerName}`,
      `Largeur : ${width} colonnes`,
      'Accents : é è à ç ô û ï €',
      separator,
      'Si ce texte et le QR code',
      's’impriment correctement,',
      'l’imprimante est prête.',
    ],
    'CAISSE-TN|TEST',
  );
}
