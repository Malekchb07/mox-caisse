import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { BUSINESS_TYPE_LABELS } from '@caisse/types';

import ClientPickerModal from '../components/ClientPickerModal';
import ReceiptModal from '../components/ReceiptModal';
import { Badge, Chip, EmptyState, FilterChips, Line, QtyStepper } from '../components/ui';
import { useAuth, useWorkspace } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { colors, sharedStyles as s } from '../theme/styles';
import type { CartItem, Client, PaymentMethod, Product, SaleRecord } from '../types';
import { formatTND, isLowStock, isToday, parseDecimal, round2 } from '../utils/format';
import { syncSale } from '../utils/sales';

const paymentMethods: PaymentMethod[] = ['Cash', 'Carte', 'Mobile'];
const QUICK_CASH = [10, 20, 50, 100];

export default function POSScreen() {
  const workspace = useWorkspace();
  const { token } = useAuth();
  const { products, sales, clients, addSale } = useData();

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Tous');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [client, setClient] = useState<Client | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [discountMode, setDiscountMode] = useState<'TND' | '%'>('TND');
  const [discountInput, setDiscountInput] = useState('');
  const [received, setReceived] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastSale, setLastSale] = useState<SaleRecord | null>(null);

  const categories = useMemo(
    () => ['Tous', ...Array.from(new Set(products.map((p) => p.category).filter((c): c is string => !!c)))],
    [products],
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (category !== 'Tous' && p.category !== category) return false;
      return !q || p.name.toLowerCase().includes(q) || p.barcode.includes(q);
    });
  }, [products, search, category]);

  const todaySales = useMemo(() => sales.filter((sale) => isToday(sale.date) && sale.status !== 'refunded'), [sales]);

  const subtotal = useMemo(() => round2(cart.reduce((sum, item) => sum + item.price * item.qty, 0)), [cart]);

  const discount = useMemo(() => {
    const raw = parseDecimal(discountInput);
    if (Number.isNaN(raw) || raw <= 0) return 0;
    const value = discountMode === '%' ? (subtotal * Math.min(raw, 100)) / 100 : Math.min(raw, subtotal);
    return round2(value);
  }, [discountInput, discountMode, subtotal]);

  const total = round2(Math.max(0, subtotal - discount));
  const receivedValue = parseDecimal(received);
  const hasReceived = method === 'Cash' && !Number.isNaN(receivedValue);
  const change = hasReceived ? round2(receivedValue - total) : null;

  const stockOf = (id: number) => products.find((p) => p.id === id)?.stock;

  const addToCart = (product: Product) => {
    const inCart = cart.find((item) => item.id === product.id)?.qty ?? 0;
    if (typeof product.stock === 'number' && inCart >= product.stock) {
      Alert.alert('Stock insuffisant', `Il ne reste que ${product.stock} × ${product.name}.`);
      return;
    }
    setCart((current) => {
      const existing = current.find((item) => item.id === product.id);
      if (existing) return current.map((item) => (item.id === product.id ? { ...item, qty: item.qty + 1 } : item));
      return [...current, { ...product, qty: 1 }];
    });
  };

  const updateQty = (id: number, delta: number) => {
    const stock = stockOf(id);
    const item = cart.find((i) => i.id === id);
    if (delta > 0 && item && typeof stock === 'number' && item.qty >= stock) {
      Alert.alert('Stock insuffisant', `Il ne reste que ${stock} en stock.`);
      return;
    }
    setCart((current) =>
      current.flatMap((entry) => {
        if (entry.id !== id) return [entry];
        const nextQty = entry.qty + delta;
        return nextQty > 0 ? [{ ...entry, qty: nextQty }] : [];
      }),
    );
  };

  // Compatible douchette Bluetooth (qui "tape" le code puis Entrée) : code-barres exact => ajout direct.
  const handleSearchSubmit = () => {
    const code = search.trim();
    if (!code) return;
    const match = products.find((p) => p.barcode === code);
    if (match) {
      addToCart(match);
      setSearch('');
    }
  };

  const resetSale = () => {
    setCart([]);
    setClient(null);
    setDiscountInput('');
    setReceived('');
    setMethod('Cash');
  };

  const confirmClear = () => {
    if (!cart.length) return;
    Alert.alert('Vider le panier', 'Supprimer tous les articles ?', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Vider', style: 'destructive', onPress: resetSale },
    ]);
  };

  const validateSale = async () => {
    if (!cart.length || submitting) return;
    if (hasReceived && change !== null && change < 0) {
      Alert.alert('Montant insuffisant', `Il manque ${formatTND(Math.abs(change))}.`);
      return;
    }

    setSubmitting(true);
    const now = new Date();
    const sale: SaleRecord = {
      id: now.getTime(),
      customer: client?.name ?? 'Client comptoir',
      clientId: client?.id,
      items: cart.map((item) => ({ productId: item.id, name: item.name, price: item.price, qty: item.qty })),
      subtotal,
      discount: discount || undefined,
      total,
      paymentMethod: method,
      amountReceived: hasReceived ? receivedValue : undefined,
      change: hasReceived && change && change > 0 ? change : undefined,
      date: now.toISOString(),
      time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: 'completed',
      synced: false,
    };

    try {
      sale.synced = await syncSale(sale, {
        companyId: workspace.company.id,
        branchId: workspace.branch.id,
        token,
      });
      addSale(sale);
      resetSale();
      setLastSale(sale);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <View style={s.card}>
          <Text style={s.eyebrow}>{BUSINESS_TYPE_LABELS[workspace.businessType]}</Text>
          <Text style={s.title}>{workspace.company.name}</Text>
          <Text style={s.subtitle}>Recherche, scan et encaissement · {workspace.branch.name}</Text>
        </View>

        <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
          <View style={[s.card, { flex: 1 }]}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 6 }}>Ventes du jour</Text>
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.textPrimary }}>{todaySales.length}</Text>
          </View>
          <View style={[s.card, { flex: 1 }]}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 6 }}>CA du jour</Text>
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.textPrimary }}>
              {formatTND(todaySales.reduce((sum, sale) => sum + sale.total, 0))}
            </Text>
          </View>
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Recherche / scanner</Text>
          <TextInput
            style={s.input}
            placeholder="Nom ou code-barres (Entrée pour ajouter)"
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="done"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {categories.length > 2 ? (
            <View style={{ marginBottom: 6 }}>
              <FilterChips options={categories} value={category} onChange={setCategory} />
            </View>
          ) : null}
          {filteredProducts.length === 0 ? <EmptyState text="Aucun produit trouvé." /> : null}
          {filteredProducts.map((product) => {
            const outOfStock = typeof product.stock === 'number' && product.stock <= 0;
            return (
              <View
                key={product.id}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingVertical: 10,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                  opacity: outOfStock ? 0.5 : 1,
                }}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{product.name}</Text>
                  <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
                    {formatTND(product.price)} • {product.barcode}
                  </Text>
                  {outOfStock ? (
                    <View style={{ marginTop: 4 }}>
                      <Badge label="Rupture" kind="danger" />
                    </View>
                  ) : isLowStock(product.stock) ? (
                    <View style={{ marginTop: 4 }}>
                      <Badge label={`Stock bas : ${product.stock}`} kind="warning" />
                    </View>
                  ) : null}
                </View>
                <TouchableOpacity
                  disabled={outOfStock}
                  style={{ backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 }}
                  onPress={() => addToCart(product)}>
                  <Text style={{ color: '#fff', fontWeight: '700' }}>Ajouter</Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={s.sectionTitle}>Panier</Text>
            {cart.length > 0 ? (
              <TouchableOpacity onPress={confirmClear}>
                <Text style={{ color: colors.danger, fontWeight: '700' }}>Vider</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {cart.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>Le panier est vide.</Text>
          ) : (
            cart.map((item) => (
              <View
                key={item.id}
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{item.name}</Text>
                  <Text style={{ color: colors.textSecondary, marginTop: 2 }}>{formatTND(item.price)}</Text>
                </View>
                <QtyStepper qty={item.qty} onMinus={() => updateQty(item.id, -1)} onPlus={() => updateQty(item.id, 1)} />
                <Text style={{ fontWeight: '700', color: colors.textPrimary, minWidth: 80, textAlign: 'right' }}>
                  {formatTND(item.price * item.qty)}
                </Text>
              </View>
            ))
          )}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Client</Text>
          <TouchableOpacity style={[s.secondaryButton]} onPress={() => setPickerOpen(true)}>
            <Text style={s.secondaryButtonText}>{client ? client.name : 'Client comptoir · Choisir un client'}</Text>
          </TouchableOpacity>
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Remise</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              style={[s.input, { flex: 1, marginBottom: 0 }]}
              placeholder="0"
              value={discountInput}
              onChangeText={setDiscountInput}
              keyboardType="decimal-pad"
            />
            <Chip label="TND" active={discountMode === 'TND'} onPress={() => setDiscountMode('TND')} />
            <Chip label="%" active={discountMode === '%'} onPress={() => setDiscountMode('%')} />
          </View>
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Paiement</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {paymentMethods.map((m) => (
              <Chip key={m} label={m} active={method === m} onPress={() => setMethod(m)} />
            ))}
          </View>

          {method === 'Cash' ? (
            <View style={{ marginTop: 12 }}>
              <TextInput
                style={s.input}
                placeholder="Montant reçu (optionnel)"
                value={received}
                onChangeText={setReceived}
                keyboardType="decimal-pad"
              />
              <FilterChips
                options={['Exact', ...QUICK_CASH.map(String)]}
                value=""
                onChange={(v) => setReceived(v === 'Exact' ? total.toFixed(2) : v)}
              />
              {change !== null ? (
                <Line
                  label={change >= 0 ? 'Monnaie à rendre' : 'Montant manquant'}
                  value={formatTND(Math.abs(change))}
                  bold
                  color={change >= 0 ? '#15803d' : colors.danger}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View
        style={{
          padding: 16,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          backgroundColor: '#fff',
        }}>
        {discount > 0 ? <Line label="Remise" value={`-${formatTND(discount)}`} color={colors.danger} /> : null}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10, marginTop: 4 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>Total</Text>
          <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>{formatTND(total)}</Text>
        </View>
        <TouchableOpacity
          style={[s.primaryButton, { opacity: !cart.length || submitting ? 0.5 : 1 }]}
          onPress={validateSale}
          disabled={!cart.length || submitting}>
          {submitting ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryButtonText}>Encaisser {formatTND(total)}</Text>}
        </TouchableOpacity>
      </View>

      <ClientPickerModal
        visible={pickerOpen}
        clients={clients}
        onClose={() => setPickerOpen(false)}
        onSelect={(c) => {
          setClient(c);
          setPickerOpen(false);
        }}
      />
      <ReceiptModal sale={lastSale} companyName={workspace.company.name} onClose={() => setLastSale(null)} />
    </SafeAreaView>
  );
}