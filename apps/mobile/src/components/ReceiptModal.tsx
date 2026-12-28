import type { FiscalTicket } from '@caisse/types';
import { useEffect, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  ScrollView,
  Share,
  TouchableOpacity,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getFiscalTicket } from '../../lib/api';
import { useAuth } from '../context/AuthContext';
import { printSaleReceipt } from '../printing/printReceipt';
import { useSettingsStore } from '../state/settingsStore';
import {
  buildReceiptText,
  formatDateTime,
  formatQty,
  formatTND,
  lineTotal,
  salePayments,
} from '../utils/format';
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
  const fiscalRef = sale?.fiscalTickets?.find((ticket) => ticket.ticketType === 'normal');
  const isTraining = fiscalRef?.operationType === 'training';
  const printer = useSettingsStore((state) => state.printer);
  const [fiscalTicket, setFiscalTicket] = useState<FiscalTicket | null>(null);
  const [fiscalError, setFiscalError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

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

  const print = async () => {
    if (!token) return;
    setPrinting(true);
    try {
      await printSaleReceipt(sale, companyName, token, fiscalRef?.recordId);
    } catch (error) {
      Alert.alert('Impression', error instanceof Error ? error.message : 'Impression impossible.');
    } finally {
      setPrinting(false);
    }
  };

  const share = () =>
    Share.share({
      message: fiscalTicket ? fiscalTicket.lines.join('\n') : buildReceiptText(sale, companyName),
    });

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.container}>
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <View style={s.card}>
            <Text style={s.eyebrow}>
              {isTraining ? 'Ticket de formation' : 'Vente enregistrée'}
            </Text>
            <Text style={s.title}>{companyName}</Text>
            <Text style={s.subtitle}>
              {fiscalRef
                ? `${isTraining ? 'Ticket formation' : 'Ticket fiscal'} N° ${fiscalRef.ticketNumber}`
                : `Ticket provisoire #${sale.id}`}{' '}
              ·{' '}
              {formatDateTime(sale.date)}
            </Text>
            <Text style={[s.subtitle, { marginTop: 4 }]}>Client : {sale.customer}</Text>
            {isTraining ? (
              <View style={{ marginTop: 8 }}>
                <Badge label="SANS VALEUR FISCALE : aucune vente enregistrée" kind="warning" />
              </View>
            ) : sale.synced === false || !fiscalRef ? (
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
                    {formatQty(item.qty, item.unit)} × {item.name}
                  </Text>
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
                    {formatTND(lineTotal(item.price, item.qty))}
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
              {salePayments(sale).map((part) => (
                <Line key={part.code} label={part.label} value={formatTND(part.amount)} />
              ))}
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

          <TouchableOpacity
            style={[s.secondaryButton, { marginTop: 16 }]}
            onPress={() => void print()}
            disabled={printing}
          >
            <Text style={s.secondaryButtonText}>
              {printing
                ? 'Impression…'
                : printer
                  ? `Imprimer sur ${printer.name}`
                  : 'Imprimer (choisir une imprimante)'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.secondaryButton, { marginTop: 10 }]} onPress={share}>
            <Text style={s.secondaryButtonText}>Partager le ticket</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.primaryButton, { marginTop: 10 }]} onPress={onClose}>
            <Text style={s.primaryButtonText}>Nouvelle vente</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
