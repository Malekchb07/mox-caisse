import React from 'react';

type Props = {
  title: string;
  price: string;
  onPress?: () => void;
};

export default function ProductCard({ title, price, onPress }: Props) {
  return (
    <div onClick={onPress} style={{ width: 180, padding: 8, borderRadius: 6, background: '#fff', border: '1px solid #eee', cursor: onPress ? 'pointer' : 'default' }}>
      <div style={{ width: 80, height: 80, background: '#f3f4f6', borderRadius: 6, marginBottom: 8 }} />
      <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
      <div style={{ marginTop: 6, fontWeight: 800 }}>{price}</div>
    </div>
  );
}
