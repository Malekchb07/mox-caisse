import React from 'react';
import { View, Text } from 'react-native';

type Line = { id: number; name: string; qty: number; price: number };

type Props = {
  lines?: Line[];
  total?: string;
};

export default function CartPanel({ lines = [], total = '0.00 TND' }: Props) {
  return (
    <View style={{ padding: 12, backgroundColor: '#fff', borderRadius: 8 }}>
      <Text style={{ fontWeight: '800', fontSize: 16, marginBottom: 8 }}>Panier</Text>
      <View>
        {lines.length === 0 ? (
          <Text style={{ color: '#888', fontStyle: 'italic' }}>Le panier est vide</Text>
        ) : (
          lines.map((l) => (
            <View key={l.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
              <Text>{l.name} x{l.qty}</Text>
              <Text>{(l.qty * l.price).toFixed(2)} TND</Text>
            </View>
          ))
        )}
      </View>
      <View style={{ marginTop: 12, flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontWeight: '800' }}>Total</Text>
        <Text style={{ fontWeight: '800' }}>{total}</Text>
      </View>
    </View>
  );
}
