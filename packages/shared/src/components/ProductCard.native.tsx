import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';

type Props = {
  title: string;
  price: string;
  onPress?: () => void;
};

export default function ProductCard({ title, price, onPress }: Props) {
  const Content = (
    <View style={{ width: 140, padding: 8, borderRadius: 6, backgroundColor: '#fff', borderWidth: 1, borderColor: '#eee' }}>
      <View style={{ width: 64, height: 64, backgroundColor: '#f3f4f6', borderRadius: 6, marginBottom: 8 }} />
      <Text style={{ fontWeight: '700', fontSize: 14 }}>{title}</Text>
      <Text style={{ marginTop: 6, fontWeight: '800' }}>{price}</Text>
    </View>
  );

  if (onPress) return <TouchableOpacity onPress={onPress}>{Content}</TouchableOpacity>;
  return Content;
}
