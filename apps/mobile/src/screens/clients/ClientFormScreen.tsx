import { useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Line } from '../../components/ui';
import { useData } from '../../context/DataContext';
import type { ClientsStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import { formatTND, isValidEmail } from '../../utils/format';

type Nav = NativeStackNavigationProp<ClientsStackParamList, 'ClientForm'>;
type Rte = RouteProp<ClientsStackParamList, 'ClientForm'>;

export default function ClientFormScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Rte>();
  const editingClient = route.params?.client;
  const { clients, addClient, updateClient } = useData();

  const [name, setName] = useState(editingClient?.name ?? '');
  const [phone, setPhone] = useState(editingClient?.phone ?? '');
  const [email, setEmail] = useState(editingClient?.email ?? '');
  const [saving, setSaving] = useState(false);
  const phoneRef = useRef<TextInput>(null);
  const emailRef = useRef<TextInput>(null);

  const purchases = editingClient?.purchaseCount ?? 0;

  const handleSave = async () => {
    if (saving) return;
    const cleanName = name.trim();
    const cleanPhone = phone.replace(/\s+/g, ' ').trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) {
      Alert.alert('Champ requis', 'Merci de renseigner un nom.');
      return;
    }
    if (cleanPhone && cleanPhone.replace(/\D/g, '').length < 8) {
      Alert.alert('Téléphone invalide', 'Le numéro doit contenir au moins 8 chiffres.');
      return;
    }
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      Alert.alert('Email invalide', 'Merci de saisir une adresse email valide.');
      return;
    }
    const duplicate = clients.find(
      (c) =>
        c.id !== editingClient?.id &&
        cleanPhone &&
        c.phone?.replace(/\s/g, '') === cleanPhone.replace(/\s/g, ''),
    );
    if (duplicate) {
      Alert.alert('Doublon', `Ce numéro est déjà utilisé par "${duplicate.name}".`);
      return;
    }

    const common = {
      name: cleanName,
      phone: cleanPhone || undefined,
      email: cleanEmail || undefined,
    };
    setSaving(true);
    try {
      if (editingClient) {
        await updateClient({ ...editingClient, ...common });
      } else {
        await addClient(common);
      }
      navigation.goBack();
    } catch (error) {
      Alert.alert(
        'Enregistrement impossible',
        error instanceof Error ? error.message : 'Impossible d’enregistrer le client.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={s.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <Text style={s.sectionTitle}>
            {editingClient ? 'Modifier le client' : 'Nouveau client'}
          </Text>

          <TextInput
            style={s.input}
            placeholder="Nom du client"
            value={name}
            onChangeText={setName}
            returnKeyType="next"
            onSubmitEditing={() => phoneRef.current?.focus()}
          />
          <TextInput
            ref={phoneRef}
            style={s.input}
            placeholder="Téléphone (optionnel)"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            returnKeyType="next"
            onSubmitEditing={() => emailRef.current?.focus()}
          />
          <TextInput
            ref={emailRef}
            style={s.input}
            placeholder="Email (optionnel)"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            returnKeyType="done"
            onSubmitEditing={handleSave}
          />

          {editingClient ? (
            <View style={[s.card, { marginTop: 8 }]}>
              <Text style={{ color: colors.textSecondary, fontWeight: '700' }}>Historique</Text>
              <Line label="Total dépensé" value={formatTND(editingClient.totalSpent)} bold />
              <Line label="Achats" value={String(purchases)} />
            </View>
          ) : null}

          <TouchableOpacity
            disabled={saving}
            style={[s.primaryButton, { marginTop: 16, opacity: saving ? 0.6 : 1 }]}
            onPress={() => void handleSave()}
          >
            <Text style={s.primaryButtonText}>
              {saving
                ? 'Enregistrement…'
                : editingClient
                  ? 'Enregistrer les modifications'
                  : 'Ajouter le client'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.secondaryButton, { marginTop: 10 }]}
            onPress={() => navigation.goBack()}
          >
            <Text style={s.secondaryButtonText}>Annuler</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
