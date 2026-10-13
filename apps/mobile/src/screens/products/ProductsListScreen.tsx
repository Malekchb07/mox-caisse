import { useMemo, useState } from 'react';
import { Alert, FlatList, SafeAreaView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Badge, EmptyState, FilterChips } from '../../components/ui';
import { useData } from '../../context/DataContext';
import type { ProductsStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import { formatTND, isLowStock } from '../../utils/format';

type Nav = NativeStackNavigationProp<ProductsStackParamList, 'ProductsList'>;

const LOW_STOCK_FILTER = 'Stock bas';

export default function ProductsListScreen() {
  const navigation = useNavigation<Nav>();
  const { products, deleteProduct } = useData();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('Tous');

  const filters = useMemo(
    () => ['Tous', LOW_STOCK_FILTER, ...Array.from(new Set(products.map((p) => p.category).filter((c): c is string => !!c)))],
    [products],
  );

  const lowStockCount = useMemo(() => products.filter((p) => isLowStock(p.stock)).length, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (filter === LOW_STOCK_FILTER) return isLowStock(p.stock);
        if (filter !== 'Tous') return p.category === filter;
        return true;
      })
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.barcode.includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [search, products, filter]);

  const confirmDelete = (id: number, name: string) => {
    Alert.alert('Supprimer le produit', `Supprimer "${name}" du catalogue ?`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => deleteProduct(id) },
    ]);
  };

  return (
    <SafeAreaView style={s.container}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        <TextInput
          style={s.input}
          placeholder="Rechercher un produit ou un code"
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
        />
        <FilterChips options={filters} value={filter} onChange={setFilter} />
        <TouchableOpacity
          style={[s.primaryButton, { marginTop: 8 }]}
          onPress={() => navigation.navigate('ProductForm', undefined)}>
          <Text style={s.primaryButtonText}>+ Nouveau produit</Text>
        </TouchableOpacity>
        <Text style={{ color: colors.textSecondary, marginTop: 10 }}>
          {filtered.length} produit(s){lowStockCount > 0 ? ` · ${lowStockCount} en stock bas` : ''}
        </Text>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <View style={[s.card, { marginBottom: 12 }]}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{item.name}</Text>
            <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
              {formatTND(item.price)} • {item.barcode}
              {item.category ? ` • ${item.category}` : ''}
            </Text>
            {typeof item.stock === 'number' ? (
              <View style={{ marginTop: 6, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <Text style={{ color: colors.textSecondary }}>Stock : {item.stock}</Text>
                {item.stock <= 0 ? <Badge label="Rupture" kind="danger" /> : isLowStock(item.stock) ? <Badge label="Stock bas" kind="warning" /> : null}
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: colors.chipBg, borderRadius: 10, paddingVertical: 8, alignItems: 'center' }}
                onPress={() => navigation.navigate('ProductForm', { product: item })}>
                <Text style={{ color: colors.chipText, fontWeight: '700' }}>Modifier</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: colors.dangerBg, borderRadius: 10, paddingVertical: 8, alignItems: 'center' }}
                onPress={() => confirmDelete(item.id, item.name)}>
                <Text style={{ color: colors.danger, fontWeight: '700' }}>Supprimer</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
        ListEmptyComponent={<EmptyState text="Aucun produit." />}
      />
    </SafeAreaView>
  );
}