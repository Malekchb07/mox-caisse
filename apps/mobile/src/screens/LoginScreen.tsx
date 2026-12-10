import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getCompanyBranding } from '../../lib/api';
import { useAuth } from '../context/AuthContext';
import { colors } from '../theme/styles';
import { isValidEmail } from '../utils/format';

const DEMO_ACCOUNTS = [
  { companyCode: 'cafe-medina', email: 'serveur@caisse.com', label: 'Serveur · Café Medina' },
  {
    companyCode: 'boutique-elissa',
    email: 'vendeur@caisse.com',
    label: 'Vendeur · Boutique Elissa',
  },
  {
    companyCode: 'epicerie-centrale',
    email: 'caissier@caisse.com',
    label: 'Caissier · Épicerie Centrale',
  },
  { companyCode: 'cafe-medina', email: 'gerant@caisse.com', label: 'Gérant · Café Medina' },
  { companyCode: 'cafe-medina', email: 'cuisine@caisse.com', label: 'Cuisine · Café Medina' },
];

export default function LoginScreen() {
  const { login, isAuthenticating } = useAuth();
  const [companyCode, setCompanyCode] = useState('');
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [brandingLoading, setBrandingLoading] = useState(false);
  const [brandingError, setBrandingError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  useEffect(() => {
    const code = companyCode.trim().toLowerCase();
    setCompanyName(null);
    setBrandingError('');
    if (!code) {
      setBrandingLoading(false);
      return;
    }

    let active = true;
    const timeout = setTimeout(() => {
      setBrandingLoading(true);
      void getCompanyBranding(code)
        .then((branding) => {
          if (!active) return;
          setCompanyName(branding?.name ?? null);
          if (!branding) setBrandingError('Code établissement introuvable.');
        })
        .catch((error: unknown) => {
          if (!active) return;
          setBrandingError(
            error instanceof Error ? error.message : 'Impossible de vérifier ce code.',
          );
        })
        .finally(() => {
          if (active) setBrandingLoading(false);
        });
    }, 350);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [companyCode]);

  const handleLogin = async () => {
    const cleanCode = companyCode.trim().toLowerCase();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanCode || !cleanEmail || !password) {
      Alert.alert(
        'Champs requis',
        'Renseignez le code établissement, votre email et votre mot de passe.',
      );
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      Alert.alert('Email invalide', 'Vérifiez le format de votre adresse email.');
      return;
    }
    try {
      await login(cleanCode, cleanEmail, password);
    } catch (error) {
      Alert.alert(
        'Connexion impossible',
        error instanceof Error ? error.message : 'Identifiants invalides.',
      );
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f7f6f2' }}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: 'center',
            paddingHorizontal: 20,
            paddingVertical: 28,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center' }}>
            <View style={{ alignItems: 'center', marginBottom: 24 }}>
              <Text
                style={{
                  color: colors.primaryDark,
                  fontSize: 34,
                  lineHeight: 42,
                  fontWeight: '800',
                  textAlign: 'center',
                }}
              >
                {companyName ?? 'Caisse POS'}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    backgroundColor: colors.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 9,
                  }}
                >
                  <Text style={{ color: '#fff', fontSize: 20, fontWeight: '900' }}>▥</Text>
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 16 }}>
                  Powered by{' '}
                  <Text style={{ color: colors.primary, fontWeight: '700' }}>Caisse POS</Text>
                </Text>
              </View>
            </View>

            <View
              style={{
                backgroundColor: '#fff',
                borderRadius: 24,
                padding: 22,
                borderWidth: 1,
                borderColor: '#ece9e2',
                shadowColor: '#14213d',
                shadowOpacity: 0.08,
                shadowRadius: 20,
                shadowOffset: { width: 0, height: 8 },
                elevation: 4,
              }}
            >
              <Text
                style={{
                  color: colors.primaryDark,
                  fontSize: 27,
                  fontWeight: '800',
                  textAlign: 'center',
                }}
              >
                Connexion
              </Text>
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 15,
                  lineHeight: 22,
                  textAlign: 'center',
                  marginTop: 6,
                }}
              >
                Accédez à votre caisse et gérez votre établissement
              </Text>

              <View style={{ marginTop: 22 }}>
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 13,
                    fontWeight: '700',
                    marginBottom: 6,
                  }}
                >
                  Code établissement
                </Text>
                <TextInput
                  accessibilityLabel="Code établissement"
                  style={{
                    minHeight: 52,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 12,
                    paddingHorizontal: 14,
                    color: colors.textPrimary,
                    backgroundColor: '#fff',
                  }}
                  placeholder="Ex. cafe-medina"
                  value={companyCode}
                  onChangeText={setCompanyCode}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="next"
                  onSubmitEditing={() => emailRef.current?.focus()}
                />
                <View style={{ minHeight: 22, justifyContent: 'center', marginTop: 3 }}>
                  {brandingLoading ? (
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      Recherche de l’établissement…
                    </Text>
                  ) : brandingError ? (
                    <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 12 }}>
                      {brandingError}
                    </Text>
                  ) : companyName ? (
                    <Text style={{ color: '#15803d', fontSize: 12 }}>
                      Établissement : {companyName}
                    </Text>
                  ) : null}
                </View>
              </View>

              <TextInput
                ref={emailRef}
                accessibilityLabel="Adresse email"
                style={{
                  minHeight: 52,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  color: colors.textPrimary,
                  backgroundColor: '#fff',
                  marginTop: 6,
                }}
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

              <View style={{ marginTop: 12 }}>
                <TextInput
                  ref={passwordRef}
                  accessibilityLabel="Mot de passe"
                  style={{
                    minHeight: 52,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 12,
                    paddingHorizontal: 14,
                    paddingRight: 100,
                    color: colors.textPrimary,
                    backgroundColor: '#fff',
                  }}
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
                  accessibilityRole="button"
                  accessibilityLabel={
                    showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'
                  }
                  onPress={() => setShowPassword((visible) => !visible)}
                  style={{
                    position: 'absolute',
                    right: 6,
                    top: 4,
                    minWidth: 76,
                    minHeight: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: colors.primary, fontWeight: '700' }}>
                    {showPassword ? 'Masquer' : 'Afficher'}
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                accessibilityRole="button"
                style={{
                  minHeight: 56,
                  marginTop: 20,
                  borderRadius: 12,
                  backgroundColor: colors.primary,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: isAuthenticating || brandingLoading ? 0.65 : 1,
                }}
                onPress={handleLogin}
                disabled={isAuthenticating || brandingLoading}
              >
                {isAuthenticating ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={{ color: '#fff', fontSize: 17, fontWeight: '800' }}>
                    Se connecter
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            {__DEV__ ? (
              <View
                style={{
                  marginTop: 16,
                  padding: 16,
                  borderRadius: 16,
                  backgroundColor: '#fff',
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <Text style={{ color: colors.textSecondary, fontWeight: '700', marginBottom: 8 }}>
                  Comptes de démonstration (développement)
                </Text>
                {DEMO_ACCOUNTS.map((account) => (
                  <TouchableOpacity
                    key={account.email}
                    accessibilityRole="button"
                    onPress={() => {
                      setCompanyCode(account.companyCode);
                      setEmail(account.email);
                      setPassword('Password123!');
                    }}
                    style={{ minHeight: 48, justifyContent: 'center' }}
                  >
                    <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>
                      {account.label}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {account.companyCode} · {account.email}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 13,
                textAlign: 'center',
                marginTop: 20,
              }}
            >
              Conçu pour les commerçants · Tunisie · TND
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
