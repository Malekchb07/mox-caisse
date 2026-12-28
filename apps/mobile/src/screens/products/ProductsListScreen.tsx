import { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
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
import type { ProductsStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import { formatQty, formatTND, isLowStock } from '../../utils/format';
import { getProductImageUrl } from '../../../lib/api';

type Nav = NativeStackNavigationProp<ProductsStackParamList, 'ProductsList'>;

const LOW_STOCK_FILTER = 'Stock bas';

export default function ProductsListScreen() {
  const navigation = useNavigation<Nav>();
  const {
    products,
    productsError,
    stockAlertsError,
    productsLoading,
    refreshProducts,
    deleteProduct,
  } = useData();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('Tous');

  const filters = useMemo(
    () => [
      'Tous',
      LOW_STOCK_FILTER,
      ...Array.from(new Set(products.map((p) => p.category).filter((c): c is string => !!c))),
    ],
    [products],
  );

  const lowStockCount = useMemo(
    () => products.filter((p) => isLowStock(p.stock, p.lowStockThreshold)).length,
    [products],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (filter === LOW_STOCK_FILTER) return isLowStock(p.stock, p.lowStockThreshold);
        if (filter !== 'Tous') return p.category === filter;
        return true;
      })
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.barcode.includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [search, products, filter]);

  const confirmDelete = (id: number, name: string) => {
    Alert.alert('Supprimer le produit', `Supprimer "${name}" du catalogue ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: () => {
          void deleteProduct(id).catch((error: unknown) =>
            Alert.alert(
              'Suppression impossible',
              error instanceof Error ? error.message : 'Réessayez.',
            ),
          );
        },
      },
    ]);
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={s.container}>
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
          onPress={() => navigation.navigate('ProductForm', undefined)}
        >
          <Text style={s.primaryButtonText}>+ Nouveau produit</Text>
        </TouchableOpacity>
        <Text style={{ color: colors.textSecondary, marginTop: 10 }}>
          {filtered.length} produit(s){lowStockCount > 0 ? ` · ${lowStockCount} en stock bas` : ''}
        </Text>
        {productsError ? (
          <TouchableOpacity
            accessibilityRole="button"
            style={[s.card, { marginTop: 10, borderColor: colors.danger, borderWidth: 1 }]}
            onPress={() => void refreshProducts()}
          >
            <Text style={{ color: colors.danger, fontWeight: '700' }}>
              Catalogue serveur indisponible : {productsError}
            </Text>
            <Text style={{ color: colors.primary, fontWeight: '700', marginTop: 6 }}>
              Touchez pour réessayer
            </Text>
          </TouchableOpacity>
        ) : null}
        {stockAlertsError ? (
          <Text style={{ color: colors.textSecondary, marginTop: 8 }}>{stockAlertsError}</Text>
        ) : null}
        {productsLoading ? (
          <Text style={{ color: colors.textSecondary, marginTop: 8 }}>
            Chargement des produits…
          </Text>
        ) : null}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const imageUri = getProductImageUrl(item.imageUrl);
          return (
            <View style={[s.card, { marginBottom: 12 }]}>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                {imageUri ? (
                  <Image
                    source={{ uri: imageUri }}
                    accessibilityLabel={`Photo de ${item.name}`}
                    style={{
                      width: 76,
                      height: 76,
                      borderRadius: 12,
                      backgroundColor: colors.border,
                    }}
                    resizeMode="cover"
                  />
                ) : (
                  <View
                    style={{
                      width: 76,
                      height: 76,
                      borderRadius: 12,
                      backgroundColor: colors.chipBg,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ color: colors.primary, fontSize: 28, fontWeight: '800' }}>
                      {item.name.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>
                    {item.name}
                  </Text>
                  <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
                    {formatTND(item.price)} • {item.barcode}
                    {item.category ? ` • ${item.category}` : ''}
                  </Text>
                  {typeof item.stock === 'number' ? (
                    <View
                      style={{ marginTop: 6, flexDirection: 'row', gap: 8, alignItems: 'center' }}
                    >
                      <Text style={{ color: colors.textSecondary }}>Stock : {formatQty(item.stock, item.unit)}</Text>
                      {item.stock <= 0 ? (
                        <Badge label="Rupture" kind="danger" />
                      ) : isLowStock(item.stock, item.lowStockThreshold) ? (
                        <Badge label="Stock bas" kind="warning" />
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    backgroundColor: colors.chipBg,
                    borderRadius: 10,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                  onPress={() => navigation.navigate('ProductForm', { product: item })}
                >
                  <Text style={{ color: colors.chipText, fontWeight: '700' }}>Modifier</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    backgroundColor: colors.dangerBg,
                    borderRadius: 10,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                  onPress={() => confirmDelete(item.id, item.name)}
                >
                  <Text style={{ color: colors.danger, fontWeight: '700' }}>Supprimer</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={<EmptyState text="Aucun produit." />}
      />
    </SafeAreaView>
  );
}
