import {
  Alert,
  Modal,
  ScrollView,
  Share,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { useState } from 'react';

import { Badge, Line } from '../../components/ui';
import { createFiscalCopy } from '../../../lib/api';
import { useAuth, useWorkspace } from '../../context/AuthContext';
import { printSaleReceipt } from '../../printing/printReceipt';
import { useSettingsStore } from '../../state/settingsStore';
import { useData } from '../../context/DataContext';
import type { SalesStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import { buildReceiptText, formatDateTime, formatQty, formatTND, lineTotal } from '../../utils/format';

type Rte = RouteProp<SalesStackParamList, 'SaleDetail'>;

export default function SaleDetailScreen() {
  const { params } = useRoute<Rte>();
  const workspace = useWorkspace();
  const { token } = useAuth();
  const [printing, setPrinting] = useState(false);
  const { sales, refundSale } = useData();
  const [refundModalVisible, setRefundModalVisible] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundLoading, setRefundLoading] = useState(false);

  // On relit la vente depuis le contexte pour refléter un remboursement / une synchro récente.
  const sale = sales.find((x) => x.id === params.sale.id) ?? params.sale;
  const refunded = sale.status === 'refunded';
  const cancelled = sale.status === 'cancelled';

  const confirmRefund = async () => {
    const reason = refundReason.trim();
    if (!reason) {
      setRefundError('Indiquez le motif du remboursement.');
      return;
    }
    setRefundLoading(true);
    setRefundError(null);
    try {
      await refundSale(sale.id, reason);
      setRefundModalVisible(false);
      setRefundReason('');
      Alert.alert(
        'Remboursement enregistré',
        'Le remboursement et le retour de stock sont tracés.',
      );
    } catch (error) {
      setRefundError(error instanceof Error ? error.message : 'Impossible de rembourser la vente.');
    } finally {
      setRefundLoading(false);
    }
  };

  const share = () => Share.share({ message: buildReceiptText(sale, workspace.company.name) });

  const original = sale.fiscalTickets?.find(
    (ticket) => ticket.operationType === 'sale' && ticket.ticketType === 'normal',
  );
  const refundTicket = sale.fiscalTickets?.find(
    (ticket) => ticket.operationType === 'refund' && ticket.ticketType === 'normal',
  );

  const runPrint = async (kind: 'copy' | 'refund' | 'provisional') => {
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
      } else if (kind === 'refund' && refundTicket) {
        recordId = refundTicket.recordId;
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
            Paiement : {sale.paymentMethod}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {refunded || cancelled ? (
              <Badge label={cancelled ? 'Annulée' : 'Remboursée'} kind="danger" />
            ) : (
              <Badge label="Payée" kind="success" />
            )}
            {sale.synced === false ? <Badge label="Non synchronisée" kind="warning" /> : null}
          </View>
          {sale.refund ? (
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
        {refundTicket ? (
          <TouchableOpacity
            style={[s.secondaryButton, { marginTop: 10 }]}
            disabled={printing}
            onPress={() => void runPrint('refund')}
          >
            <Text style={s.secondaryButtonText}>
              Imprimer le ticket de remboursement N° {refundTicket.ticketNumber}
            </Text>
          </TouchableOpacity>
        ) : null}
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
            onPress={() => {
              setRefundError(null);
              setRefundModalVisible(true);
            }}
          >
            <Text style={{ color: colors.danger, fontWeight: '800' }}>Rembourser la vente</Text>
          </TouchableOpacity>
        ) : null}
        {!refunded && !cancelled && sale.syncState !== 'synced' ? (
          <Text style={{ color: colors.textSecondary, marginTop: 12 }}>
            Synchronisez cette vente avant de pouvoir la rembourser.
          </Text>
        ) : null}
      </ScrollView>
      <Modal
        visible={refundModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setRefundModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            padding: 20,
            backgroundColor: 'rgba(0,0,0,0.45)',
          }}
        >
          <View style={s.card}>
            <Text style={s.sectionTitle}>Confirmer le remboursement</Text>
            <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>
              Remboursement intégral de {formatTND(sale.total)}. Le stock sera restauré une seule
              fois.
            </Text>
            <TextInput
              style={s.input}
              placeholder="Motif obligatoire"
              value={refundReason}
              onChangeText={setRefundReason}
              maxLength={500}
              multiline
            />
            {refundError ? (
              <Text style={{ color: colors.danger, marginTop: 8 }}>{refundError}</Text>
            ) : null}
            <TouchableOpacity
              style={[s.primaryButton, { marginTop: 12, opacity: refundLoading ? 0.6 : 1 }]}
              onPress={() => void confirmRefund()}
              disabled={refundLoading}
            >
              <Text style={s.primaryButtonText}>
                {refundLoading ? 'Enregistrement…' : 'Confirmer'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.secondaryButton, { marginTop: 8 }]}
              onPress={() => setRefundModalVisible(false)}
              disabled={refundLoading}
            >
              <Text style={s.secondaryButtonText}>Retour</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
