import React from 'react';

type Props = { branch?: string; user?: string };

export default function TopBar({ branch = 'Succursale', user = 'Utilisateur' }: Props) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: 56, background: '#fff', padding: '0 12px', borderBottom: '1px solid #eee' }}>
      <div>{branch}</div>
      <div style={{ color: '#666' }}>{user}</div>
    </div>
  );
}
