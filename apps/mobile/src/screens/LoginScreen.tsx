import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { useAuth } from '../context/AuthContext';
import { colors, sharedStyles as s } from '../theme/styles';
import { isValidEmail } from '../utils/format';

const DEMO_ACCOUNTS = [
  { email: 'serveur@caisse.com', label: 'Serveur · Café Medina' },
  { email: 'vendeur@caisse.com', label: 'Vendeur · Boutique Elissa' },
  { email: 'caissier@caisse.com', label: 'Caissier · Épicerie Centrale' },
  { email: 'gerant@caisse.com', label: 'Gérant · Café Medina' },
  { email: 'cuisine@caisse.com', label: 'Cuisine · Café Medina' },
];

export default function LoginScreen() {
  const { login, isAuthenticating } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const passwordRef = useRef<TextInput>(null);

  const handleLogin = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      Alert.alert('Champs requis', 'Renseignez votre email et votre mot de passe.');
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      Alert.alert('Email invalide', 'Vérifiez le format de votre adresse email.');
      return;
    }
    try {
      await login(cleanEmail, password);
    } catch (error) {
      Alert.alert('Connexion impossible', error instanceof Error ? error.message : 'Identifiants invalides.');
    }
  };

  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }}
          keyboardShouldPersistTaps="handled">
          <View style={s.card}>
            <Text style={s.eyebrow}>Caisse POS</Text>
            <Text style={s.title}>Connexion</Text>
            <Text style={s.subtitle}>
              L’interface affichée dépend de votre établissement et de votre rôle, pas d’un choix manuel.
            </Text>

            <TextInput
              style={s.input}
              placeholder="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />

            <View>
              <TextInput
                ref={passwordRef}
                style={[s.input, { paddingRight: 90 }]}
                placeholder="Mot de passe"
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoComplete="password"
                returnKeyType="go"
                onSubmitEditing={handleLogin}
              />
              <TouchableOpacity
                onPress={() => setShowPassword((v) => !v)}
                style={{ position: 'absolute', right: 14, top: 0, bottom: 0, justifyContent: 'center' }}>
                <Text style={{ color: colors.primary, fontWeight: '700' }}>{showPassword ? 'Masquer' : 'Afficher'}</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[s.primaryButton, { marginTop: 16, opacity: isAuthenticating ? 0.6 : 1 }]}
              onPress={handleLogin}
              disabled={isAuthenticating}>
              {isAuthenticating ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryButtonText}>Se connecter</Text>}
            </TouchableOpacity>
          </View>

          {__DEV__ ? (
            <View style={[s.card, { marginTop: 16 }]}>
              <Text style={{ color: colors.textSecondary, fontWeight: '700', marginBottom: 8 }}>
                Comptes de démonstration (dev uniquement)
              </Text>
              {DEMO_ACCOUNTS.map((account) => (
                <TouchableOpacity
                  key={account.email}
                  onPress={() => {
                    setEmail(account.email);
                    setPassword('Password123!');
                  }}
                  style={{ paddingVertical: 8 }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>{account.label}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{account.email}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}