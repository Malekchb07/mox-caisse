import { ORDER_METHOD_LABELS, ORDER_STATUS_LABELS, OrderStatus, OrderView } from '@caisse/types';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { Alert, Linking, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getOpenOrders, orderAction, OrderAction } from '../../../lib/api';
import { Badge, Chip, EmptyState, FilterChips, type Tone } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useNewOrderCount } from '../../hooks/useNewOrders';
import { usePosConfigStore } from '../../state/posConfigStore';
import { colors, sharedStyles as s } from '../../theme/styles';
import { formatTND } from '../../utils/format';

const TABS = ['À traiter', 'Prêtes', 'En livraison'] as const;
type Tab = (typeof TABS)[number];
const STATUSES: Record<Tab, OrderStatus[]> = {
  'À traiter': ['new', 'confirmed'],
  Prêtes: ['ready'],
  'En livraison': ['shipped'],
};
const TONES: Partial<Record<OrderStatus, Tone>> = { new: 'warning', ready: 'success' };
const muted = { color: colors.textSecondary, marginTop: 4 } as const;
const amount = (text: string) => Number(text.replace(',', '.'));

/** Commandes à accepter, préparer et remettre. Demande une connexion : le stock est partagé. */
export default function OrdersScreen() {
  const { token } = useAuth();
  const modes = usePosConfigStore((state) => state.config.paymentModes);
  const [tab, setTab] = useState<Tab>('À traiter');
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Record<string, string>>({});
  const [paying, setPaying] = useState<{ id: string; code: string; reference: string } | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const open = await getOpenOrders(token);
      setOrders(open);
      useNewOrderCount.setState({ count: open.filter((order) => order.status === 'new').length });
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Commandes indisponibles.');
    }
  }, [token]);
  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), 30_000);
      return () => clearInterval(timer);
    }, [load]),
  );

  const act = async (order: OrderView, action: OrderAction, body: object, done: string) => {
    if (!token || busy) return;
    setBusy(true);
    try {
      await orderAction(order.id, action, body, token);
      setPaying(null);
      Alert.alert(order.reference, done);
    } catch (failure) {
      Alert.alert(order.reference, failure instanceof Error ? failure.message : 'Opération impossible.');
    } finally {
      setBusy(false);
      await load();
    }
  };
  const prepare = (order: OrderView) => {
    const lines = order.items.map((item) => ({
      itemId: item.id,
      quantity: found[item.id] === undefined ? item.quantity : amount(found[item.id]!),
    }));
    if (lines.some((line) => !Number.isFinite(line.quantity))) {
      Alert.alert(order.reference, 'Vérifiez les quantités trouvées.');
      return;
    }
    void act(order, 'prepare', { lines }, 'Commande prête : la marchandise est mise de côté.');
  };
  const pay = (order: OrderView) => {
    if (!paying) return;
    void act(
      order,
      'pay',
      {
        paymentCode: paying.code,
        expectedTotal: order.total,
        ...(paying.reference.trim() ? { reference: paying.reference.trim() } : {}),
      },
      `${formatTND(order.total)} encaissés. Le ticket est dans l’historique.`,
    );
  };

  const shown = (orders ?? []).filter((order) => STATUSES[tab].includes(order.status));
  const button = (label: string, onPress: () => void, secondary = false) => (
    <TouchableOpacity
      disabled={busy}
      style={[secondary ? s.secondaryButton : s.primaryButton, { marginTop: 12 }]}
      onPress={onPress}
    >
      <Text style={secondary ? s.secondaryButtonText : s.primaryButtonText}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={s.container}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        <Text style={s.title}>Commandes</Text>
        {error ? (
          <Text onPress={() => void load()} style={{ color: colors.danger, marginTop: 8 }}>
            {error} · Touchez pour réessayer
          </Text>
        ) : null}
        <View style={{ marginTop: 12 }}>
          <FilterChips options={TABS} value={tab} onChange={setTab} />
        </View>
        {orders && shown.length === 0 ? <EmptyState text="Aucune commande ici." /> : null}
        {shown.map((order) => {
          const preparing = order.status === 'confirmed';
          const toPay = !order.saleId && ((order.status === 'ready' && order.method === 'pickup') || order.status === 'shipped');
          const mode = paying?.id === order.id ? modes.find((row) => row.code === paying.code) : undefined;
          return (
            <View key={order.id} style={[s.card, { marginTop: 16 }]}>
              <Text style={{ fontWeight: '800', fontSize: 18, color: colors.textPrimary }}>
                {order.reference} · {formatTND(order.total)}
              </Text>
              <View style={{ marginTop: 6 }}>
                <Badge label={ORDER_STATUS_LABELS[order.status]} kind={TONES[order.status] ?? 'neutral'} />
              </View>
              <Text style={{ color: colors.textPrimary, marginTop: 8 }}>
                {order.customer.name} ·{' '}
                <Text
                  style={{ color: colors.primary, fontWeight: '700' }}
                  onPress={() => void Linking.openURL(`tel:+216${order.customer.phone}`).catch(() => undefined)}
                >
                  {order.customer.phone}
                </Text>
              </Text>
              <Text style={muted}>
                {ORDER_METHOD_LABELS[order.method]}
                {order.address ? ` : ${order.address}, ${order.zone}` : ''}
                {order.saleId ? ' · déjà payée' : ''}
              </Text>
              {order.note ? <Text style={muted}>« {order.note} »</Text> : null}
              {order.items.map((item) => (
                <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 8 }}>
                  <Text style={{ flex: 1, color: colors.textPrimary, fontSize: 16 }}>
                    {item.preparedQuantity ?? item.quantity} × {item.productName}
                    {item.preparedQuantity !== null && item.preparedQuantity < item.quantity
                      ? ` (manque ${Math.round((item.quantity - item.preparedQuantity) * 1000) / 1000})`
                      : ''}
                  </Text>
                  {preparing ? (
                    <TextInput
                      accessibilityLabel={`Trouvé : ${item.productName}`}
                      style={[s.input, { width: 90, marginBottom: 0, textAlign: 'right' }]}
                      keyboardType="decimal-pad"
                      value={found[item.id] ?? String(item.quantity)}
                      onChangeText={(text) => setFound((current) => ({ ...current, [item.id]: text }))}
                    />
                  ) : null}
                </View>
              ))}
              {order.status === 'new'
                ? button('Accepter', () => void act(order, 'accept', {}, 'Commande acceptée. Prévenez le client.'))
                : null}
              {preparing ? button('Marquer prête', () => prepare(order)) : null}
              {order.status === 'ready' && order.method === 'delivery' ? (
                <Text style={muted}>Départ en tournée : page « Commandes » du back-office.</Text>
              ) : null}
              {order.status === 'shipped' && order.saleId
                ? button('Livrée', () => void act(order, 'deliver', {}, 'Commande livrée.'))
                : null}
              {toPay && !mode
                ? button(order.method === 'pickup' ? 'Encaisser et remettre' : 'Livrée et payée', () =>
                    setPaying({ id: order.id, code: modes[0]?.code ?? 'cash', reference: '' }),
                  )
                : null}
              {mode && paying ? (
                <View style={{ marginTop: 12 }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {modes.map((row) => (
                      <Chip
                        key={row.code}
                        label={row.name}
                        active={row.code === paying.code}
                        onPress={() => setPaying({ ...paying, code: row.code, reference: '' })}
                      />
                    ))}
                  </View>
                  {mode.kind !== 'cash' && mode.kind !== 'account' ? (
                    <TextInput
                      accessibilityLabel="Référence du paiement"
                      style={[s.input, { marginTop: 10, marginBottom: 0 }]}
                      placeholder={mode.kind === 'store_credit' ? 'Code du bon' : 'Référence (facultatif)'}
                      value={paying.reference}
                      onChangeText={(reference) => setPaying({ ...paying, reference })}
                      maxLength={60}
                    />
                  ) : null}
                  {button(`Encaisser ${formatTND(order.total)}`, () => pay(order))}
                  {button('Fermer', () => setPaying(null), true)}
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
