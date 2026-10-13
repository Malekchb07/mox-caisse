import React from 'react';

type Line = { id: number; name: string; qty: number; price: number };

type Props = {
  lines?: Line[];
  total?: string;
};

export default function CartPanel({ lines = [], total = '0.00 TND' }: Props) {
  return (
    <div style={{ padding: 12, background: '#fff', borderRadius: 8 }}>
      <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 8 }}>Panier</div>
      <div>
        {lines.length === 0 ? (
          <div style={{ color: '#888', fontStyle: 'italic' }}>Le panier est vide</div>
        ) : (
          lines.map((l) => (
            <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
              <div>{l.name} x{l.qty}</div>
              <div>{(l.qty * l.price).toFixed(2)} TND</div>
            </div>
          ))
        )}
      </div>
      <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}>
        <div>Total</div>
        <div>{total}</div>
      </div>
    </div>
  );
}
