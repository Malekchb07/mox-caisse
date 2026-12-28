import { useMemo, useState } from 'react';
import {
  FlatList,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Badge, EmptyState, FilterChips } from '../../components/ui';
import { useData } from '../../context/DataContext';
import type { SalesStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import {
  formatTND,
  inPeriod,
  paymentLabel,
  PERIODS,
  saleNet,
  salePayments,
  type Period,
} from '../../utils/format';

type Nav = NativeStackNavigationProp<SalesStackParamList, 'SalesHistory'>;


export default function SalesHistoryScreen() {
  const navigation = useNavigation<Nav>();
  const { sales, salesError, salesLoading, refreshSales } = useData();
  const [method, setMethod] = useState('Tous');
  // Modes réellement utilisés : un mode renommé ou désactivé reste filtrable.
  const methods = useMemo(
    () => ['Tous', ...new Set(sales.flatMap((sale) => salePayments(sale).map((part) => part.label)))],
    [sales],
  );
  const [period, setPeriod] = useState<Period>("Aujourd'hui");
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales
      .filter((sale) => inPeriod(sale.date, period))
      .filter((sale) => method === 'Tous' || salePayments(sale).some((part) => part.label === method))
      .filter(
        (sale) => !q || sale.customer.toLowerCase().includes(q) || String(sale.id).includes(q),
      )
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [sales, method, period, search]);

  const totalFiltered = useMemo(
    () =>
      filtered
        .filter((sale) => sale.status !== 'refunded' && sale.status !== 'cancelled')
        .reduce((sum, sale) => sum + saleNet(sale), 0),
    [filtered],
  );

  return (
    <SafeAreaView edges={['left', 'right']} style={s.container}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        {salesError ? (
          <TouchableOpacity style={s.card} onPress={() => void refreshSales()}>
            <Text style={{ color: colors.danger, fontWeight: '700' }}>{salesError}</Text>
            <Text style={{ color: colors.primary, marginTop: 6 }}>Touchez pour réessayer</Text>
          </TouchableOpacity>
        ) : null}
        {salesLoading ? (
          <Text style={{ color: colors.textSecondary }}>Chargement des ventes…</Text>
        ) : null}
        <TextInput
          style={s.input}
          placeholder="Rechercher (client, table, n° ticket)"
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
        />
        <FilterChips options={PERIODS} value={period} onChange={setPeriod} />
        <FilterChips options={methods} value={method} onChange={setMethod} />
        <View
          style={[
            s.card,
            {
              flexDirection: 'row',
              justifyContent: 'space-between',
              marginTop: 8,
              marginBottom: 12,
            },
          ]}
        >
          <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
            {filtered.length} vente(s)
          </Text>
          <Text style={{ fontWeight: '800', color: colors.textPrimary }}>
            {formatTND(totalFiltered)}
          </Text>
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16, paddingTop: 0, paddingBottom: 32 }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const refunded = item.status === 'refunded';
          const cancelled = item.status === 'cancelled';
          return (
            <TouchableOpacity
              style={[s.card, { marginBottom: 12, opacity: refunded || cancelled ? 0.6 : 1 }]}
              onPress={() => navigation.navigate('SaleDetail', { sale: item })}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
                    {item.customer}
                  </Text>
                  <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
                    {item.time} • {paymentLabel(item)}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                    {refunded ? <Badge label="Remboursée" kind="danger" /> : null}
                    {!refunded && item.refundedAmount ? (
                      <Badge
                        label={`Retour partiel : ${formatTND(item.refundedAmount)}`}
                        kind="warning"
                      />
                    ) : null}
                    {cancelled ? <Badge label="Annulée" kind="danger" /> : null}
                    {item.synced === false ? (
                      <Badge label="Non synchronisée" kind="warning" />
                    ) : null}
                  </View>
                </View>
                <Text
                  style={{
                    fontWeight: '800',
                    color: colors.textPrimary,
                    textDecorationLine: refunded ? 'line-through' : 'none',
                  }}
                >
                  {formatTND(item.total)}
                </Text>
              </View>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={<EmptyState text="Aucune vente pour ce filtre." />}
      />
    </SafeAreaView>
  );
}
