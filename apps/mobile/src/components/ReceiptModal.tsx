import { Modal, SafeAreaView, ScrollView, Share, TouchableOpacity, Text, View } from 'react-native';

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
  if (!sale) return null;

  const share = () => Share.share({ message: buildReceiptText(sale, companyName) });

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.container}>
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <View style={s.card}>
            <Text style={s.eyebrow}>Vente enregistrée</Text>
            <Text style={s.title}>{companyName}</Text>
            <Text style={s.subtitle}>
              Ticket #{sale.id} · {formatDateTime(sale.date)}
            </Text>
            <Text style={[s.subtitle, { marginTop: 4 }]}>Client : {sale.customer}</Text>
            {sale.synced === false ? (
              <View style={{ marginTop: 8 }}>
                <Badge label="En attente de synchronisation" kind="warning" />
              </View>
            ) : null}
          </View>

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
                <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{formatTND(item.price * item.qty)}</Text>
              </View>
            ))}
            {sale.discount ? (
              <>
                <Line label="Sous-total" value={formatTND(sale.subtotal ?? sale.total + sale.discount)} />
                <Line label="Remise" value={`-${formatTND(sale.discount)}`} color={colors.danger} />
              </>
            ) : null}
            <Line label="Total" value={formatTND(sale.total)} bold />
            <Line label="Paiement" value={sale.paymentMethod} />
            {sale.amountReceived != null ? <Line label="Reçu" value={formatTND(sale.amountReceived)} /> : null}
            {sale.change != null && sale.change > 0 ? <Line label="Rendu monnaie" value={formatTND(sale.change)} bold /> : null}
          </View>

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
