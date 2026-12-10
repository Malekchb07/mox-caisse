import { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Linking,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { EmptyState, FilterChips } from '../../components/ui';
import { useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import type { ClientsStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import { formatTND } from '../../utils/format';

type Nav = NativeStackNavigationProp<ClientsStackParamList, 'ClientsList'>;

const SORTS = ['Nom', 'Dépenses'] as const;
type Sort = (typeof SORTS)[number];

export default function ClientsListScreen() {
  const navigation = useNavigation<Nav>();
  const workspace = useWorkspace();
  const { clients, clientsError, clientsLoading, deleteClient, refreshClients } = useData();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('Nom');
  const canDelete = workspace.user.roles.some((role) => role === 'manager' || role === 'owner');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = q
      ? clients.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.phone?.includes(q) ||
            c.email?.toLowerCase().includes(q),
        )
      : clients;
    return [...base].sort((a, b) =>
      sort === 'Nom' ? a.name.localeCompare(b.name) : b.totalSpent - a.totalSpent,
    );
  }, [search, clients, sort]);

  const confirmDelete = (id: number, name: string) => {
    Alert.alert(
      'Supprimer le client',
      `Supprimer "${name}" ? Ses ventes passées sont conservées.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: () => {
            void deleteClient(id).catch((error: unknown) =>
              Alert.alert(
                'Suppression impossible',
                error instanceof Error ? error.message : 'Impossible de supprimer le client.',
              ),
            );
          },
        },
      ],
    );
  };

  const call = (phone: string) =>
    Linking.openURL(`tel:${phone.replace(/\s/g, '')}`).catch(() => undefined);

  return (
    <SafeAreaView edges={['left', 'right']} style={s.container}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        {clientsError ? (
          <Text
            onPress={() => void refreshClients()}
            style={{ color: colors.danger, marginBottom: 10 }}
          >
            {clientsError} · Touchez pour réessayer
          </Text>
        ) : null}
        {clientsLoading ? (
          <Text style={{ color: colors.textSecondary, marginBottom: 10 }}>
            Chargement des clients…
          </Text>
        ) : null}
        <TextInput
          style={s.input}
          placeholder="Rechercher (nom, téléphone, email)"
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
        />
        <FilterChips options={SORTS} value={sort} onChange={setSort} />
        <TouchableOpacity
          style={[s.primaryButton, { marginTop: 8 }]}
          onPress={() => navigation.navigate('ClientForm', undefined)}
        >
          <Text style={s.primaryButtonText}>+ Nouveau client</Text>
        </TouchableOpacity>
        <Text style={{ color: colors.textSecondary, marginTop: 10 }}>
          {filtered.length} client(s)
        </Text>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <View style={[s.card, { marginBottom: 12 }]}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>
              {item.name}
            </Text>
            {item.phone ? (
              <Text style={{ color: colors.textSecondary, marginTop: 2 }}>{item.phone}</Text>
            ) : null}
            {item.email ? (
              <Text style={{ color: colors.textSecondary, marginTop: 2 }}>{item.email}</Text>
            ) : null}
            <Text style={{ color: colors.textSecondary, marginTop: 2 }}>
              {item.purchaseCount} achat(s) · Total dépensé : {formatTND(item.totalSpent)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              {item.phone ? (
                <TouchableOpacity
                  style={{
                    flex: 1,
                    backgroundColor: colors.chipBg,
                    borderRadius: 10,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                  onPress={() => call(item.phone!)}
                >
                  <Text style={{ color: colors.chipText, fontWeight: '700' }}>Appeler</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.chipBg,
                  borderRadius: 10,
                  paddingVertical: 8,
                  alignItems: 'center',
                }}
                onPress={() => navigation.navigate('ClientForm', { client: item })}
              >
                <Text style={{ color: colors.chipText, fontWeight: '700' }}>Modifier</Text>
              </TouchableOpacity>
              {canDelete ? (
                <TouchableOpacity
                  style={{
                    flex: 1,
                    backgroundColor: colors.dangerBg,
                    borderRadius: 10,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                  onPress={() => confirmDelete(item.id, item.name)}
                >
                  <Text style={{ color: colors.danger, fontWeight: '700' }}>Supprimer</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        )}
        ListEmptyComponent={<EmptyState text="Aucun client." />}
      />
    </SafeAreaView>
  );
}
