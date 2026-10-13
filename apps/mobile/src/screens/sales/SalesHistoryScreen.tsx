import { useMemo, useState } from 'react';
import { FlatList, SafeAreaView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Badge, EmptyState, FilterChips } from '../../components/ui';
import { useData } from '../../context/DataContext';
import type { SalesStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import type { PaymentMethod } from '../../types';
import { PERIODS, formatTND, inPeriod, type Period } from '../../utils/format';

type Nav = NativeStackNavigationProp<SalesStackParamList, 'SalesHistory'>;

const METHOD_FILTERS: Array<PaymentMethod | 'Tous'> = ['Tous', 'Cash', 'Carte', 'Mobile'];

export default function SalesHistoryScreen() {
  const navigation = useNavigation<Nav>();
  const { sales } = useData();
  const [method, setMethod] = useState<(typeof METHOD_FILTERS)[number]>('Tous');
  const [period, setPeriod] = useState<Period>("Aujourd'hui");
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales
      .filter((sale) => inPeriod(sale.date, period))
      .filter((sale) => method === 'Tous' || sale.paymentMethod === method)
      .filter((sale) => !q || sale.customer.toLowerCase().includes(q) || String(sale.id).includes(q))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [sales, method, period, search]);

  const totalFiltered = useMemo(
    () => filtered.filter((sale) => sale.status !== 'refunded').reduce((sum, sale) => sum + sale.total, 0),
    [filtered],
  );

  return (
    <SafeAreaView style={s.container}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        <TextInput
          style={s.input}
          placeholder="Rechercher (client, table, n° ticket)"
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
        />
        <FilterChips options={PERIODS} value={period} onChange={setPeriod} />
        <FilterChips options={METHOD_FILTERS} value={method} onChange={setMethod} />
        <View style={[s.card, { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, marginBottom: 12 }]}>
          <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{filtered.length} vente(s)</Text>
          <Text style={{ fontWeight: '800', color: colors.textPrimary }}>{formatTND(totalFiltered)}</Text>
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16, paddingTop: 0, paddingBottom: 32 }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const refunded = item.status === 'refunded';
          return (
            <TouchableOpacity
              style={[s.card, { marginBottom: 12, opacity: refunded ? 0.6 : 1 }]}
              onPress={() => navigation.navigate('SaleDetail', { sale: item })}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{item.customer}</Text>
                  <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
                    {item.time} • {item.paymentMethod}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                    {refunded ? <Badge label="Remboursée" kind="danger" /> : null}
                    {item.synced === false ? <Badge label="Non synchronisée" kind="warning" /> : null}
                  </View>
                </View>
                <Text
                  style={{
                    fontWeight: '800',
                    color: colors.textPrimary,
                    textDecorationLine: refunded ? 'line-through' : 'none',
                  }}>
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