import React from 'react';

export default function CategoryPill({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: '#fff', padding: '8px 12px', borderRadius: 20, border: '1px solid #eee', marginRight: 8 }}>{children}</div>
  );
}
