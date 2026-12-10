import { getFiscalTicketEscPos } from '../../lib/api';
import { useSettingsStore } from '../state/settingsStore';
import type { SaleRecord } from '../types';
import { buildReceiptText } from '../utils/format';
import { printBytes } from './bluetoothPrinter';
import { buildEscPos } from './escpos';

/**
 * Imprime le ticket d'une vente sur l'imprimante Bluetooth choisie.
 * - Ticket fiscal (numéroté par le serveur) : flux ESC/POS officiel avec QR code.
 * - Vente non synchronisée : ticket provisoire clairement marqué « non fiscal ».
 */
export async function printSaleReceipt(
  sale: SaleRecord,
  companyName: string,
  token: string,
  recordId?: string,
): Promise<void> {
  const { printer, paperWidth } = useSettingsStore.getState();
  if (!printer) {
    throw new Error('Aucune imprimante choisie. Réglages → Imprimante Bluetooth.');
  }
  const fiscalRecordId =
    recordId ?? sale.fiscalTickets?.find((ticket) => ticket.ticketType === 'normal')?.recordId;
  const data = fiscalRecordId
    ? await getFiscalTicketEscPos(fiscalRecordId, paperWidth, token)
    : buildEscPos([
        '*** TICKET PROVISOIRE ***',
        '*** NON FISCAL ***',
        ...buildReceiptText(sale, companyName).split('\n'),
        'Le ticket fiscal sera émis à la',
        'synchronisation de la vente.',
      ]);
  await printBytes(printer.id, data);
}
