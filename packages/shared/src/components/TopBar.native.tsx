import React from 'react';
import { View, Text } from 'react-native';

type Props = { branch?: string; user?: string };

export default function TopBar({ branch = 'Succursale', user = 'Utilisateur' }: Props) {
  return (
    <View style={{ height: 56, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee', paddingHorizontal: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <Text>{branch}</Text>
      <Text style={{ color: '#666' }}>{user}</Text>
    </View>
  );
}
