import { Alert, SafeAreaView, ScrollView, Share, Text, TouchableOpacity, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';

import { Badge, Line } from '../../components/ui';
import { useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import type { SalesStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import { buildReceiptText, formatDateTime, formatTND } from '../../utils/format';

type Rte = RouteProp<SalesStackParamList, 'SaleDetail'>;

export default function SaleDetailScreen() {
  const { params } = useRoute<Rte>();
  const workspace = useWorkspace();
  const { sales, refundSale } = useData();

  // On relit la vente depuis le contexte pour refléter un remboursement / une synchro récente.
  const sale = sales.find((x) => x.id === params.sale.id) ?? params.sale;
  const refunded = sale.status === 'refunded';

  const confirmRefund = () => {
    Alert.alert(
      'Rembourser la vente',
      `Annuler la vente de ${formatTND(sale.total)} ? Le stock sera remis à jour.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Rembourser',
          style: 'destructive',
          onPress: () => {
            refundSale(sale.id);
            Alert.alert('Vente remboursée', 'La vente a été marquée comme remboursée.');
          },
        },
      ],
    );
  };

  const share = () => Share.share({ message: buildReceiptText(sale, workspace.company.name) });

  return (
    <SafeAreaView style={s.container}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        <View style={s.card}>
          <Text style={s.sectionTitle}>{sale.customer}</Text>
          <Text style={{ color: colors.textSecondary }}>
            Ticket #{sale.id} • {formatDateTime(sale.date)}
          </Text>
          <Text style={{ color: colors.textSecondary, marginTop: 2 }}>Paiement : {sale.paymentMethod}</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {refunded ? <Badge label="Remboursée" kind="danger" /> : <Badge label="Payée" kind="success" />}
            {sale.synced === false ? <Badge label="Non synchronisée" kind="warning" /> : null}
          </View>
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
              }}>
              <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>
                {item.qty} × {item.name}
              </Text>
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{formatTND(item.price * item.qty)}</Text>
            </View>
          ))}
          {sale.discount ? (
            <>
              <Line label="Sous-total" value={formatTND(sale.subtotal ?? sale.total + sale.discount)} />
              <Line label="Remise" value={`-${formatTND(sale.discount)}`} color={colors.danger} />
            </>
          ) : null}
          <Line label="Total" value={formatTND(sale.total)} bold />
          {sale.amountReceived != null ? <Line label="Reçu" value={formatTND(sale.amountReceived)} /> : null}
          {sale.change != null && sale.change > 0 ? <Line label="Rendu" value={formatTND(sale.change)} /> : null}
        </View>

        <TouchableOpacity style={[s.secondaryButton, { marginTop: 16 }]} onPress={share}>
          <Text style={s.secondaryButtonText}>Partager / imprimer le ticket</Text>
        </TouchableOpacity>
        {!refunded ? (
          <TouchableOpacity
            style={{ marginTop: 10, backgroundColor: colors.dangerBg, borderRadius: 12, paddingVertical: 14, alignItems: 'center' }}
            onPress={confirmRefund}>
            <Text style={{ color: colors.danger, fontWeight: '800' }}>Rembourser la vente</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}