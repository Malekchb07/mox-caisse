import type { FiscalTicket } from '@caisse/types';
import { useEffect, useState } from 'react';
import {
  Image,
  Modal,
  SafeAreaView,
  ScrollView,
  Share,
  TouchableOpacity,
  Text,
  View,
} from 'react-native';

import { getFiscalTicket } from '../../lib/api';
import { useAuth } from '../context/AuthContext';
import { buildReceiptText, formatDateTime, formatTND } from '../utils/format';
import { colors, sharedStyles as s } from '../theme/styles';
import type { SaleRecord } from '../types';
import { Badge, Line } from './ui';

export default function ReceiptModal({
  sale,
  companyName,
  onClose,
}: {
  sale: SaleRecord | null;
  companyName: string;
  onClose: () => void;
}) {
  const { token } = useAuth();
  const fiscalRef = sale?.fiscalTickets?.find((ticket) => ticket.operationType === 'sale');
  const [fiscalTicket, setFiscalTicket] = useState<FiscalTicket | null>(null);
  const [fiscalError, setFiscalError] = useState<string | null>(null);

  useEffect(() => {
    setFiscalTicket(null);
    setFiscalError(null);
    if (!fiscalRef || !token) return;
    let cancelled = false;
    getFiscalTicket(fiscalRef.recordId, token)
      .then((ticket) => {
        if (!cancelled) setFiscalTicket(ticket);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setFiscalError(error instanceof Error ? error.message : 'Ticket fiscal indisponible.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fiscalRef?.recordId, token]);

  if (!sale) return null;

  const share = () =>
    Share.share({
      message: fiscalTicket ? fiscalTicket.lines.join('\n') : buildReceiptText(sale, companyName),
    });

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.container}>
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <View style={s.card}>
            <Text style={s.eyebrow}>Vente enregistrée</Text>
            <Text style={s.title}>{companyName}</Text>
            <Text style={s.subtitle}>
              {fiscalRef ? `Ticket fiscal N° ${fiscalRef.ticketNumber}` : `Ticket provisoire #${sale.id}`} ·{' '}
              {formatDateTime(sale.date)}
            </Text>
            <Text style={[s.subtitle, { marginTop: 4 }]}>Client : {sale.customer}</Text>
            {sale.synced === false || !fiscalRef ? (
              <View style={{ marginTop: 8 }}>
                <Badge
                  label="Non fiscal : le ticket numéroté sera émis à la synchronisation"
                  kind="warning"
                />
              </View>
            ) : null}
          </View>

          {fiscalTicket ? (
            <View style={[s.card, { marginTop: 16, alignItems: 'center' }]}>
              <Text
                style={{
                  fontFamily: 'monospace',
                  fontSize: 11,
                  color: colors.textPrimary,
                  alignSelf: 'stretch',
                }}>
                {fiscalTicket.lines.join('\n')}
              </Text>
              <Image
                source={{ uri: fiscalTicket.qrDataUrl }}
                style={{ width: 140, height: 140, marginTop: 12 }}
                accessibilityLabel={`QR code du ticket ${fiscalTicket.ticketNumber}`}
              />
            </View>
          ) : (
            <View style={[s.card, { marginTop: 16 }]}>
              {sale.items.map((item, index) => (
                <View
                  key={`${item.productId}-${index}`}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    paddingVertical: 6,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                  }}>
                  <Text style={{ color: colors.textPrimary }}>
                    {item.qty} × {item.name}
                  </Text>
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
                    {formatTND(item.price * item.qty)}
                  </Text>
                </View>
              ))}
              {sale.discount ? (
                <>
                  <Line
                    label="Sous-total"
                    value={formatTND(sale.subtotal ?? sale.total + sale.discount)}
                  />
                  <Line label="Remise" value={`-${formatTND(sale.discount)}`} color={colors.danger} />
                </>
              ) : null}
              <Line label="Total TTC" value={formatTND(sale.total)} bold />
              <Line label="Paiement" value={sale.paymentMethod} />
              {sale.amountReceived != null ? (
                <Line label="Reçu" value={formatTND(sale.amountReceived)} />
              ) : null}
              {sale.change != null && sale.change > 0 ? (
                <Line label="Rendu monnaie" value={formatTND(sale.change)} bold />
              ) : null}
              {fiscalError ? (
                <Text style={[s.subtitle, { marginTop: 8, color: colors.danger }]}>{fiscalError}</Text>
              ) : null}
            </View>
          )}

          <TouchableOpacity style={[s.secondaryButton, { marginTop: 16 }]} onPress={share}>
            <Text style={s.secondaryButtonText}>Partager / imprimer le ticket</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.primaryButton, { marginTop: 10 }]} onPress={onClose}>
            <Text style={s.primaryButtonText}>Nouvelle vente</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
