import {
  Alert,
  ScrollView,
  Share,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { useState } from 'react';

import ReturnModal from '../../components/ReturnModal';
import { Badge, Line } from '../../components/ui';
import { createFiscalCopy, type RefundPayload } from '../../../lib/api';
import { useAuth, useWorkspace } from '../../context/AuthContext';
import { printSaleReceipt } from '../../printing/printReceipt';
import { useSettingsStore } from '../../state/settingsStore';
import { useData } from '../../context/DataContext';
import type { SalesStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import {
  buildReceiptText,
  formatDateTime,
  formatQty,
  formatTND,
  lineTotal,
  salePayments,
} from '../../utils/format';

type Rte = RouteProp<SalesStackParamList, 'SaleDetail'>;

export default function SaleDetailScreen() {
  const { params } = useRoute<Rte>();
  const workspace = useWorkspace();
  const { token } = useAuth();
  const [printing, setPrinting] = useState(false);
  const { sales, refundSale } = useData();
  const [returning, setReturning] = useState(false);

  // On relit la vente depuis le contexte pour refléter un remboursement / une synchro récente.
  const sale = sales.find((x) => x.id === params.sale.id) ?? params.sale;
  const refunded = sale.status === 'refunded';
  const cancelled = sale.status === 'cancelled';

  const submitReturn = async (input: RefundPayload) => {
    const saved = await refundSale(sale.id, input);
    setReturning(false);
    const credit = saved.refunds
      ?.find((refund) => refund.id === input.id)
      ?.payments.find((part) => part.kind === 'store_credit');
    Alert.alert(
      'Retour enregistré',
      credit?.reference
        ? `Crédit magasin de ${formatTND(credit.amount)}. Code du bon à remettre au client : ${credit.reference}`
        : 'Le remboursement et le stock sont tracés.',
    );
  };

  const share = () => Share.share({ message: buildReceiptText(sale, workspace.company.name) });

  const original = sale.fiscalTickets?.find(
    (ticket) => ticket.operationType === 'sale' && ticket.ticketType === 'normal',
  );
  const refundTickets = (sale.fiscalTickets ?? []).filter(
    (ticket) => ticket.operationType === 'refund' && ticket.ticketType === 'normal',
  );

  const runPrint = async (kind: 'copy' | 'provisional' | { refundRecordId: string }) => {
    if (!token) return;
    if (!useSettingsStore.getState().printer) {
      // Vérifié avant de créer la copie : une copie fiscale non imprimée resterait au journal.
      Alert.alert('Impression', 'Aucune imprimante choisie. Réglages → Imprimante Bluetooth.');
      return;
    }
    setPrinting(true);
    try {
      let recordId: string | undefined;
      if (kind === 'copy' && original) {
        // Art. 7 : un duplicata porte la mention « COPIE » et son propre numéro.
        recordId = (await createFiscalCopy(original.recordId, token)).recordId;
      } else if (typeof kind === 'object') {
        recordId = kind.refundRecordId;
      }
      await printSaleReceipt(sale, workspace.company.name, token, recordId);
    } catch (error) {
      Alert.alert('Impression', error instanceof Error ? error.message : 'Impression impossible.');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={s.container}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        <View style={s.card}>
          <Text style={s.sectionTitle}>{sale.customer}</Text>
          <Text style={{ color: colors.textSecondary }}>
            {original ? `Ticket fiscal N° ${original.ticketNumber}` : `Ticket provisoire #${sale.id}`} •{' '}
            {formatDateTime(sale.date)}
          </Text>
          <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
            Paiement :{' '}
            {salePayments(sale)
              .map((part) => `${part.label} ${formatTND(part.amount)}`)
              .join(' + ')}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {refunded || cancelled ? (
              <Badge label={cancelled ? 'Annulée' : 'Remboursée'} kind="danger" />
            ) : (
              <Badge
                label={sale.refundedAmount ? 'Retour partiel' : 'Payée'}
                kind={sale.refundedAmount ? 'warning' : 'success'}
              />
            )}
            {sale.synced === false ? <Badge label="Non synchronisée" kind="warning" /> : null}
          </View>
          {sale.refunds?.length
            ? sale.refunds.map((refund) => (
                <Text key={refund.id} style={{ color: colors.textSecondary, marginTop: 8 }}>
                  Retour de {formatTND(refund.amount)} · {refund.reason} ·{' '}
                  {formatDateTime(refund.createdAt)}
                </Text>
              ))
            : sale.refund ? (
                <Text style={{ color: colors.textSecondary, marginTop: 8 }}>
                  Motif : {sale.refund.reason} · {formatDateTime(sale.refund.createdAt)}
                </Text>
              ) : null}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Articles</Text>
          {sale.items.map((item, index) => (
            <View
              key={`${item.productId}-${index}`}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                paddingVertical: 8,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
              }}
            >
              <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>
                {formatQty(item.qty, item.unit)} × {item.name}
                {item.returnedQuantity
                  ? ` (retourné : ${formatQty(item.returnedQuantity, item.unit)})`
                  : ''}
              </Text>
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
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
          <Line label="Total" value={formatTND(sale.total)} bold />
          {sale.amountReceived != null ? (
            <Line label="Reçu" value={formatTND(sale.amountReceived)} />
          ) : null}
          {sale.change != null && sale.change > 0 ? (
            <Line label="Rendu" value={formatTND(sale.change)} />
          ) : null}
        </View>

        <TouchableOpacity
          style={[s.secondaryButton, { marginTop: 16 }]}
          disabled={printing}
          onPress={() => void runPrint(original ? 'copy' : 'provisional')}
        >
          <Text style={s.secondaryButtonText}>
            {printing
              ? 'Impression…'
              : original
                ? 'Imprimer une copie (numérotée)'
                : 'Imprimer le ticket provisoire'}
          </Text>
        </TouchableOpacity>
        {refundTickets.map((ticket) => (
          <TouchableOpacity
            key={ticket.recordId}
            style={[s.secondaryButton, { marginTop: 10 }]}
            disabled={printing}
            onPress={() => void runPrint({ refundRecordId: ticket.recordId })}
          >
            <Text style={s.secondaryButtonText}>
              Imprimer le ticket de retour N° {ticket.ticketNumber}
            </Text>
          </TouchableOpacity>
        ))}
        <TouchableOpacity style={[s.secondaryButton, { marginTop: 10 }]} onPress={share}>
          <Text style={s.secondaryButtonText}>Partager le ticket</Text>
        </TouchableOpacity>
        {!refunded && !cancelled && sale.syncState === 'synced' ? (
          <TouchableOpacity
            style={{
              marginTop: 10,
              backgroundColor: colors.dangerBg,
              borderRadius: 12,
              paddingVertical: 14,
              alignItems: 'center',
            }}
            onPress={() => setReturning(true)}
          >
            <Text style={{ color: colors.danger, fontWeight: '800' }}>Retour d’articles</Text>
          </TouchableOpacity>
        ) : null}
        {!refunded && !cancelled && sale.syncState !== 'synced' ? (
          <Text style={{ color: colors.textSecondary, marginTop: 12 }}>
            Synchronisez cette vente avant d’enregistrer un retour.
          </Text>
        ) : null}
      </ScrollView>
      {returning ? (
        <ReturnModal sale={sale} onClose={() => setReturning(false)} onSubmit={submitReturn} />
      ) : null}
    </SafeAreaView>
  );
}
