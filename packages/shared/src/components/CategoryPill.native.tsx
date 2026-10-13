import React from 'react';
import { View, Text } from 'react-native';

export default function CategoryPill({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: '#eee', marginRight: 8 }}>
      <Text>{children}</Text>
    </View>
  );
}
