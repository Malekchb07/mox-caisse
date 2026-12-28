import { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Text,
  TextInput,
  View,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, sharedStyles as s } from '../theme/styles';
import type { Client } from '../types';
import { formatTND } from '../utils/format';
import { EmptyState } from './ui';

export default function ClientPickerModal({
  visible,
  clients,
  onSelect,
  onClose,
}: {
  visible: boolean;
  clients: Client[];
  onSelect: (client: Client | null) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) => c.name.toLowerCase().includes(q) || c.phone?.includes(q) || c.cards?.some((card) => card.toLowerCase() === q));
  }, [clients, search]);

  const pick = (client: Client | null) => {
    setSearch('');
    onSelect(client);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.container}>
        <View style={{ padding: 16, paddingBottom: 0 }}>
          <Text style={s.sectionTitle}>Choisir un client</Text>
          <TextInput style={s.input} placeholder="Rechercher (nom, téléphone ou carte)" value={search} onChangeText={setSearch} />
          <TouchableOpacity style={[s.secondaryButton, { marginTop: 12 }]} onPress={() => pick(null)}>
            <Text style={s.secondaryButtonText}>Client comptoir (sans fiche)</Text>
          </TouchableOpacity>
        </View>
        <FlatList
          data={filtered}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={{ padding: 16 }}
          renderItem={({ item }) => (
            <TouchableOpacity style={[s.card, { marginBottom: 10 }]} onPress={() => pick(item)}>
              <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{item.name}</Text>
              {item.phone ? <Text style={{ color: colors.textSecondary, marginTop: 2 }}>{item.phone}</Text> : null}
              {item.balance ? (
                <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
                  {item.balance > 0 ? `Doit ${formatTND(item.balance)}` : `Avance de ${formatTND(-item.balance)}`}
                </Text>
              ) : null}
            </TouchableOpacity>
          )}
          ListEmptyComponent={<EmptyState text="Aucun client trouvé." />}
        />
        <TouchableOpacity style={[s.secondaryButton, { margin: 16 }]} onPress={onClose}>
          <Text style={s.secondaryButtonText}>Fermer</Text>
        </TouchableOpacity>
      </SafeAreaView>
    </Modal>
  );
}
