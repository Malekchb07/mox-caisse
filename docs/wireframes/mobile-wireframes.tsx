import React from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Image } from 'react-native';

// Simple wireframe components for POSScreen (tablet-first)

export function TopBar() {
  return (
    <View style={styles.topBar}>
      <Text style={styles.topBarText}>Branch • La Marsa</Text>
      <Text style={styles.topBarUser}>Ahmed (Caissier)</Text>
    </View>
  );
}

export function CategoryCarousel() {
  const cats = ['Tous', 'Boissons', 'Sandwich', 'Pâtisserie', 'Promos'];
  return (
    <ScrollView horizontal style={styles.categoryBar} showsHorizontalScrollIndicator={false}>
      {cats.map((c) => (
        <View key={c} style={styles.categoryPill}>
          <Text>{c}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

function ProductCard({ title, price }: { title: string; price: string }) {
  return (
    <TouchableOpacity style={styles.productCard}>
      <View style={styles.productImagePlaceholder} />
      <Text numberOfLines={1} style={styles.productTitle}>{title}</Text>
      <Text style={styles.productPrice}>{price}</Text>
    </TouchableOpacity>
  );
}

export function ProductGrid() {
  const mock = new Array(12).fill(0).map((_, i) => ({ id: i, title: `Produit ${i + 1}`, price: `${(i + 1) * 1.5} TND` }));
  return (
    <View style={styles.grid}>
      {mock.map((p) => (
        <ProductCard key={p.id} title={p.title} price={p.price} />
      ))}
    </View>
  );
}

export function CartPanel() {
  return (
    <View style={styles.cartPanel}>
      <Text style={styles.cartTitle}>Panier</Text>
      <View style={styles.cartItemRow}>
        <Text>Produit 1 x1</Text>
        <Text>3.00 TND</Text>
      </View>
      <View style={styles.cartTotals}>
        <Text>Total</Text>
        <Text style={styles.totalAmount}>3.00 TND</Text>
      </View>
      <TouchableOpacity style={styles.payButton}>
        <Text style={{ color: 'white', fontWeight: '700' }}>Payer</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function MobileWireframeDemo() {
  return (
    <View style={styles.container}>
      <TopBar />
      <View style={styles.content}>
        <View style={styles.leftCol}>
          <CategoryCarousel />
          <ScrollView>
            <ProductGrid />
          </ScrollView>
        </View>
        <View style={styles.rightCol}>
          <CartPanel />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fafafa' },
  topBar: { height: 56, backgroundColor: '#ffffff', borderBottomWidth: 1, borderColor: '#eee', paddingHorizontal: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  topBarText: { fontWeight: '600' },
  topBarUser: { color: '#666' },
  content: { flex: 1, flexDirection: 'row' },
  leftCol: { flex: 2, padding: 12 },
  rightCol: { width: 360, borderLeftWidth: 1, borderColor: '#eee', padding: 12, backgroundColor: '#fff' },
  categoryBar: { height: 48, marginBottom: 8 },
  categoryPill: { backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 8, marginRight: 8, borderRadius: 20, borderWidth: 1, borderColor: '#ddd', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  productCard: { width: '30%', margin: '1.5%', backgroundColor: '#fff', padding: 8, borderRadius: 6, alignItems: 'center', borderWidth: 1, borderColor: '#f0f0f0' },
  productImagePlaceholder: { width: 64, height: 64, backgroundColor: '#eee', borderRadius: 6, marginBottom: 8 },
  productTitle: { fontSize: 12 },
  productPrice: { fontWeight: '700', marginTop: 4 },
  cartPanel: { flex: 1 },
  cartTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  cartItemRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderColor: '#f6f6f6' },
  cartTotals: { marginTop: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  totalAmount: { fontSize: 18, fontWeight: '800' },
  payButton: { marginTop: 16, backgroundColor: '#2b8aef', padding: 14, borderRadius: 8, alignItems: 'center' }
});
