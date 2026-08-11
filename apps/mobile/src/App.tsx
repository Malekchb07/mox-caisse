import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { createSale, loginToBackend } from './lib/api';

type Product = {
  id: number;
  name: string;
  price: number;
  barcode: string;
};

type CartItem = Product & {
  qty: number;
};

type SaleRecord = {
  id: number;
  customer: string;
  total: number;
  time: string;
};

const products: Product[] = [
  { id: 1, name: 'Café', price: 4.5, barcode: '001' },
  { id: 2, name: 'Croissant', price: 3.2, barcode: '002' },
  { id: 3, name: 'Sandwich', price: 8.0, barcode: '003' },
  { id: 4, name: 'Eau 50cl', price: 2.0, barcode: '004' },
];

const initialHistory: SaleRecord[] = [
  { id: 101, customer: 'Client A', total: 12.5, time: '09:15' },
  { id: 102, customer: 'Client B', total: 8.0, time: '10:40' },
];

const paymentMethods = ['Cash', 'Carte', 'Mobile'] as const;

export default function App() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [email, setEmail] = useState('caissier@caisse.com');
  const [password, setPassword] = useState('Password123!');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedMethod, setSelectedMethod] = useState<(typeof paymentMethods)[number]>('Cash');
  const [history, setHistory] = useState<SaleRecord[]>(initialHistory);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [token, setToken] = useState('');

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter((product) => product.name.toLowerCase().includes(q) || product.barcode.includes(q));
  }, [search]);

  const subtotal = useMemo(() => cart.reduce((sum, item) => sum + item.price * item.qty, 0), [cart]);

  const addToCart = (product: Product) => {
    setCart((current) => {
      const existing = current.find((item) => item.id === product.id);
      if (existing) {
        return current.map((item) => (item.id === product.id ? { ...item, qty: item.qty + 1 } : item));
      }
      return [...current, { ...product, qty: 1 }];
    });
  };

  const updateQty = (id: number, delta: number) => {
    setCart((current) =>
      current.flatMap((item) => {
        if (item.id !== id) return [item];
        const nextQty = item.qty + delta;
        return nextQty > 0 ? [{ ...item, qty: nextQty }] : [];
      }),
    );
  };

  const validateSale = async () => {
    if (!cart.length) return;

    try {
      const payload = {
        id: Date.now().toString(),
        companyId: 'demo-company',
        branchId: 'demo-branch',
        amount: subtotal,
        currency: 'TND',
        createdAt: new Date().toISOString(),
      };

      await createSale(payload, token);

      const sale: SaleRecord = {
        id: Date.now(),
        customer: 'Client mobile',
        total: subtotal,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setHistory((current) => [sale, ...current]);
      setCart([]);
      Alert.alert('Vente enregistrée', 'La vente a bien été envoyée au backend.');
    } catch (error) {
      Alert.alert('Erreur', error instanceof Error ? error.message : 'Impossible d’enregistrer la vente.');
    }
  };

  const handleLogin = async () => {
    if (!email || !password) return;

    setIsAuthenticating(true);
    try {
      const response = await loginToBackend(email, password);
      setToken(response.accessToken);
      setLoggedIn(true);
    } catch (error) {
      Alert.alert('Connexion impossible', error instanceof Error ? error.message : 'Identifiants invalides.');
    } finally {
      setIsAuthenticating(false);
    }
  };

  if (!loggedIn) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="dark-content" />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.loginContainer}>
          <View style={styles.loginCard}>
            <Text style={styles.eyebrow}>Connexion caissier</Text>
            <Text style={styles.title}>Bienvenue sur la caisse</Text>
            <Text style={styles.subtitle}>Connectez-vous avec le compte caissier Prisma.</Text>
            <Text style={styles.subtitle}>Compte de démo: caissier@caisse.com / Password123!</Text>

            <TextInput
              style={styles.input}
              placeholder="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
            />

            <TextInput
              style={styles.input}
              placeholder="Mot de passe"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
            />

            <TouchableOpacity style={styles.primaryButton} onPress={handleLogin} disabled={isAuthenticating}>
              {isAuthenticating ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Se connecter</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.headerCard}>
          <Text style={styles.eyebrow}>Caisse POS</Text>
          <Text style={styles.title}>Terminal de vente mobile</Text>
          <Text style={styles.subtitle}>Recherche de produits, panier modifiable et historique de ventes.</Text>
        </View>

        <View style={styles.topGrid}>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Ventes du jour</Text>
            <Text style={styles.metricValue}>{history.length}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Montant</Text>
            <Text style={styles.metricValue}>{subtotal.toFixed(2)} TND</Text>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Recherche / scanner</Text>
          <TextInput
            style={styles.input}
            placeholder="Rechercher un produit ou un code"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
          />
          {filteredProducts.map((product) => (
            <View key={product.id} style={styles.productRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.productName}>{product.name}</Text>
                <Text style={styles.productPrice}>{product.price.toFixed(2)} TND • {product.barcode}</Text>
              </View>
              <TouchableOpacity style={styles.addButton} onPress={() => addToCart(product)}>
                <Text style={styles.addButtonText}>Ajouter</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Panier</Text>
          {cart.length === 0 ? (
            <Text style={styles.emptyText}>Le panier est vide.</Text>
          ) : (
            cart.map((item) => (
              <View key={item.id} style={styles.cartRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cartItemName}>{item.name}</Text>
                  <Text style={styles.productPrice}>{item.price.toFixed(2)} TND</Text>
                </View>
                <View style={styles.qtyControls}>
                  <TouchableOpacity style={styles.qtyButton} onPress={() => updateQty(item.id, -1)}>
                    <Text style={styles.qtyButtonText}>−</Text>
                  </TouchableOpacity>
                  <Text style={styles.cartItemQty}>{item.qty}</Text>
                  <TouchableOpacity style={styles.qtyButton} onPress={() => updateQty(item.id, 1)}>
                    <Text style={styles.qtyButtonText}>+</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.cartItemPrice}>{(item.price * item.qty).toFixed(2)} TND</Text>
              </View>
            ))
          )}

          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Sous-total</Text>
            <Text style={styles.summaryValue}>{subtotal.toFixed(2)} TND</Text>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Paiement</Text>
          <View style={styles.paymentRow}>
            {paymentMethods.map((method) => (
              <TouchableOpacity
                key={method}
                style={[styles.paymentChip, selectedMethod === method && styles.paymentChipSelected]}
                onPress={() => setSelectedMethod(method)}>
                <Text style={[styles.paymentChipText, selectedMethod === method && styles.paymentChipTextSelected]}>{method}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity style={styles.primaryButton} onPress={validateSale}>
            <Text style={styles.primaryButtonText}>Valider la vente</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>Synchroniser</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Historique des ventes</Text>
          {history.map((sale) => (
            <View key={sale.id} style={styles.historyRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.historyCustomer}>{sale.customer}</Text>
                <Text style={styles.historyTime}>{sale.time}</Text>
              </View>
              <Text style={styles.historyTotal}>{sale.total.toFixed(2)} TND</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f4f6fb',
  },
  loginContainer: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
  },
  loginCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 24,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 4,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  headerCard: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: 18,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 4,
  },
  eyebrow: {
    color: '#2563eb',
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
  },
  subtitle: {
    color: '#6b7280',
    fontSize: 14,
    lineHeight: 20,
  },
  input: {
    backgroundColor: '#f3f4f6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
    color: '#111827',
  },
  topGrid: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
  },
  metricLabel: {
    color: '#6b7280',
    fontSize: 12,
    marginBottom: 6,
  },
  metricValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  sectionCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 3,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 12,
  },
  productRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  productName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
  },
  productPrice: {
    color: '#6b7280',
    marginTop: 2,
  },
  addButton: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  addButtonText: {
    color: '#ffffff',
    fontWeight: '700',
  },
  cartRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  cartItemName: {
    flex: 1,
    fontWeight: '700',
    color: '#111827',
  },
  qtyControls: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 10,
  },
  qtyButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#e5e7eb',
    justifyContent: 'center',
    alignItems: 'center',
  },
  qtyButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  cartItemQty: {
    marginHorizontal: 8,
    fontWeight: '700',
    color: '#111827',
  },
  cartItemPrice: {
    fontWeight: '700',
    color: '#111827',
    minWidth: 80,
    textAlign: 'right',
  },
  emptyText: {
    color: '#6b7280',
    fontStyle: 'italic',
  },
  summaryRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#e5e7eb',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  summaryLabel: {
    fontWeight: '700',
    color: '#111827',
  },
  summaryValue: {
    fontWeight: '800',
    color: '#111827',
  },
  paymentRow: {
    flexDirection: 'row',
    gap: 8,
  },
  paymentChip: {
    backgroundColor: '#e0e7ff',
    borderRadius: 999,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  paymentChipSelected: {
    backgroundColor: '#2563eb',
  },
  paymentChipText: {
    color: '#1d4ed8',
    fontWeight: '700',
  },
  paymentChipTextSelected: {
    color: '#ffffff',
  },
  actionsRow: {
    gap: 10,
    marginBottom: 16,
  },
  primaryButton: {
    backgroundColor: '#0f172a',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 16,
  },
  secondaryButton: {
    backgroundColor: '#dbeafe',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1d4ed8',
    fontWeight: '800',
    fontSize: 16,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  historyCustomer: {
    fontWeight: '700',
    color: '#111827',
  },
  historyTime: {
    color: '#6b7280',
    marginTop: 2,
  },
  historyTotal: {
    fontWeight: '800',
    color: '#111827',
  },
});
