import { useState } from 'react';
import { Alert, SafeAreaView, ScrollView, Switch, Text, TouchableOpacity, View } from 'react-native';
import { BUSINESS_TYPE_LABELS, STAFF_ROLE_LABELS } from '@caisse/types';

import { Badge, Line } from '../../components/ui';
import { useAuth, useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { colors, sharedStyles as s } from '../../theme/styles';
import { syncSale } from '../../utils/sales';

export default function SettingsScreen() {
  const workspace = useWorkspace();
  const { logout, token } = useAuth();
  const { sales, markSaleSynced } = useData();

  const [printerConnected, setPrinterConnected] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [showCompanyOnReceipt, setShowCompanyOnReceipt] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  const roleLabel = workspace.user.roles.map((role) => STAFF_ROLE_LABELS[role]).join(', ');
  const pending = sales.filter((sale) => sale.synced === false);

  const handleSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      let ok = 0;
      for (const sale of pending) {
        const sent = await syncSale(sale, {
          companyId: workspace.company.id,
          branchId: workspace.branch.id,
          token,
        });
        if (sent) {
          markSaleSynced(sale.id);
          ok += 1;
        }
      }
      setLastSync(new Date());
      if (pending.length === 0) {
        Alert.alert('Synchronisation', 'Tout est déjà à jour.');
      } else if (ok === pending.length) {
        Alert.alert('Synchronisation', `${ok} vente(s) synchronisée(s).`);
      } else {
        Alert.alert('Synchronisation partielle', `${ok}/${pending.length} vente(s) envoyée(s). Réessayez plus tard.`);
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const testPrint = () => {
    if (!printerConnected) {
      Alert.alert('Imprimante', "Aucune imprimante connectée. Activez l'imprimante Bluetooth d'abord.");
      return;
    }
    Alert.alert('Imprimante', "Ticket de test envoyé à l'imprimante.");
  };

  const confirmLogout = () => {
    const warning = pending.length
      ? `${pending.length} vente(s) ne sont pas encore synchronisées. Se déconnecter quand même ?`
      : 'Voulez-vous vous déconnecter ?';
    Alert.alert('Déconnexion', warning, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Déconnexion', style: 'destructive', onPress: logout },
    ]);
  };

  return (
    <SafeAreaView style={s.container}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        <View style={s.card}>
          <Text style={s.sectionTitle}>Session</Text>
          <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
            {workspace.user.firstName} {workspace.user.lastName}
          </Text>
          <Text style={{ color: colors.textSecondary, marginTop: 4 }}>{workspace.user.email}</Text>
          <Text style={{ color: colors.textPrimary, marginTop: 8 }}>{workspace.company.name}</Text>
          <Text style={{ color: colors.textSecondary }}>
            {BUSINESS_TYPE_LABELS[workspace.businessType]} · {workspace.branch.name}
          </Text>
          <Text style={{ color: colors.textSecondary, marginTop: 4 }}>{roleLabel}</Text>
          <TouchableOpacity style={[s.secondaryButton, { marginTop: 12 }]} onPress={confirmLogout}>
            <Text style={s.secondaryButtonText}>Se déconnecter</Text>
          </TouchableOpacity>
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Imprimante & tickets</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.textPrimary }}>Imprimante Bluetooth connectée</Text>
            <Switch value={printerConnected} onValueChange={setPrinterConnected} />
          </View>
          <View
            style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 12 }}>
            <Text style={{ color: colors.textPrimary }}>Nom de l&apos;établissement sur le ticket</Text>
            <Switch value={showCompanyOnReceipt} onValueChange={setShowCompanyOnReceipt} />
          </View>
          <TouchableOpacity style={s.secondaryButton} onPress={testPrint}>
            <Text style={s.secondaryButtonText}>Imprimer un ticket de test</Text>
          </TouchableOpacity>
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Synchronisation</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text style={{ color: colors.textPrimary }}>Synchronisation automatique</Text>
            <Switch value={autoSync} onValueChange={setAutoSync} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {pending.length > 0 ? (
              <Badge label={`${pending.length} vente(s) en attente`} kind="warning" />
            ) : (
              <Badge label="Tout est synchronisé" kind="success" />
            )}
          </View>
          {lastSync ? (
            <Text style={{ color: colors.textSecondary, marginTop: 6 }}>
              Dernière synchro : {lastSync.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
          ) : null}
          <TouchableOpacity
            style={[s.primaryButton, { marginTop: 12, opacity: isSyncing ? 0.6 : 1 }]}
            onPress={handleSync}
            disabled={isSyncing}>
            <Text style={s.primaryButtonText}>{isSyncing ? 'Synchronisation...' : 'Synchroniser maintenant'}</Text>
          </TouchableOpacity>
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>À propos</Text>
          <Line label="Application" value="Caisse POS" />
          <Line label="Devise" value="TND" />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}