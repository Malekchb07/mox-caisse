import { useState } from 'react';
import {
  Alert,
  SafeAreaView,
  ScrollView,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { BUSINESS_TYPE_LABELS, STAFF_ROLE_LABELS } from '@caisse/types';

import { Badge, Line } from '../../components/ui';
import { useAuth, useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { colors, sharedStyles as s } from '../../theme/styles';

export default function SettingsScreen() {
  const workspace = useWorkspace();
  const { logout } = useAuth();
  const { sales, syncPendingSales, approvePriceConflict } = useData();

  const [printerConnected, setPrinterConnected] = useState(false);
  const [showCompanyOnReceipt, setShowCompanyOnReceipt] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [resolvingSaleId, setResolvingSaleId] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  const roleLabel = workspace.user.roles.map((role) => STAFF_ROLE_LABELS[role]).join(', ');
  const pending = sales.filter((sale) => sale.synced === false);
  const priceConflicts = pending.filter(
    (sale) => sale.syncState === 'conflict' && sale.priceConflict,
  );
  const otherConflicts = pending.filter(
    (sale) => sale.syncState === 'conflict' && !sale.priceConflict,
  );
  const retryableSales = pending.filter((sale) => sale.syncState === 'pending' && sale.syncError);
  const canApprovePrice = workspace.user.roles.some(
    (role) => role === 'manager' || role === 'owner',
  );

  const handleSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const result = await syncPendingSales();
      setLastSync(new Date());
      if (result.synced === 0 && result.failed === 0 && result.conflicts === 0) {
        const unresolvedCount = priceConflicts.length + otherConflicts.length;
        Alert.alert(
          'Synchronisation',
          unresolvedCount === 0
            ? 'Tout est déjà à jour.'
            : `${unresolvedCount} vente(s) nécessitent encore une intervention. Consultez les détails ci-dessous.`,
        );
      } else if (result.failed === 0 && result.conflicts === 0) {
        Alert.alert('Synchronisation', `${result.synced} vente(s) synchronisée(s).`);
      } else {
        Alert.alert(
          'Synchronisation partielle',
          `${result.synced} vente(s) synchronisée(s), ${result.conflicts} conflit(s) de catalogue et ${result.failed} échec(s). Consultez les détails ci-dessous.`,
        );
      }
    } catch (error) {
      Alert.alert(
        'Synchronisation impossible',
        error instanceof Error ? error.message : 'Impossible de relire la file de ventes locale.',
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const confirmPriceConflict = (saleId: string, customer: string, details: string) => {
    Alert.alert(
      'Validation du responsable',
      `Valider le ticket de ${customer} avec ses prix d’origine ?\n\n${details}\n\nCette action sera enregistrée avec votre compte.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Valider le prix du ticket',
          onPress: () => {
            setResolvingSaleId(saleId);
            void approvePriceConflict(saleId)
              .then((approved) => {
                if (!approved) {
                  Alert.alert(
                    'Validation impossible',
                    'La vente n’a pas été acceptée. Vérifiez le réseau ou le détail du conflit.',
                  );
                }
              })
              .catch((error: unknown) =>
                Alert.alert(
                  'Validation impossible',
                  error instanceof Error ? error.message : 'Impossible de valider cette vente.',
                ),
              )
              .finally(() => setResolvingSaleId(null));
          },
        },
      ],
    );
  };

  const testPrint = () => {
    if (!printerConnected) {
      Alert.alert(
        'Imprimante',
        "Aucune imprimante connectée. Activez l'imprimante Bluetooth d'abord.",
      );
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
          <View
            style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <Text style={{ color: colors.textPrimary }}>Imprimante Bluetooth connectée</Text>
            <Switch value={printerConnected} onValueChange={setPrinterConnected} />
          </View>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: 12,
              marginBottom: 12,
            }}
          >
            <Text style={{ color: colors.textPrimary }}>
              Nom de l&apos;établissement sur le ticket
            </Text>
            <Switch value={showCompanyOnReceipt} onValueChange={setShowCompanyOnReceipt} />
          </View>
          <TouchableOpacity style={s.secondaryButton} onPress={testPrint}>
            <Text style={s.secondaryButtonText}>Imprimer un ticket de test</Text>
          </TouchableOpacity>
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Synchronisation</Text>
          <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>
            Envoi automatique au retour du réseau et à la réouverture de l’application.
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {pending.length > 0 ? (
              <Badge label={`${pending.length} vente(s) en attente`} kind="warning" />
            ) : (
              <Badge label="Tout est synchronisé" kind="success" />
            )}
          </View>
          {lastSync ? (
            <Text style={{ color: colors.textSecondary, marginTop: 6 }}>
              Dernière synchro :{' '}
              {lastSync.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
          ) : null}
          {priceConflicts.map((sale) => (
            <View
              key={sale.id}
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 10,
                backgroundColor: colors.dangerBg,
              }}
            >
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
                Écart catalogue · {sale.customer}
              </Text>
              <Text style={{ color: colors.textSecondary, marginTop: 4 }}>
                {sale.syncError ?? 'Un produit a changé ou a été supprimé depuis le ticket.'}
              </Text>
              <Text style={{ color: colors.textSecondary, marginTop: 4 }}>
                {sale.items
                  .map((item) => `${item.name} × ${item.qty} · ${item.price} TND`)
                  .join('\n')}
              </Text>
              {canApprovePrice ? (
                <TouchableOpacity
                  disabled={resolvingSaleId === sale.id}
                  style={[
                    s.secondaryButton,
                    { marginTop: 8, opacity: resolvingSaleId === sale.id ? 0.6 : 1 },
                  ]}
                  onPress={() =>
                    confirmPriceConflict(
                      sale.id,
                      sale.customer,
                      sale.items
                        .map((item) => `${item.name} × ${item.qty} : ${item.price} TND`)
                        .join('\n'),
                    )
                  }
                >
                  <Text style={s.secondaryButtonText}>
                    {resolvingSaleId === sale.id
                      ? 'Validation…'
                      : 'Valider et envoyer les prix du ticket'}
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={{ color: colors.danger, marginTop: 8 }}>
                  Un responsable doit valider ce ticket.
                </Text>
              )}
            </View>
          ))}
          {otherConflicts.map((sale) => (
            <Text key={sale.id} style={{ color: colors.danger, marginTop: 10 }}>
              {sale.customer} : {sale.syncError ?? 'Conflit à résoudre avant synchronisation.'}
            </Text>
          ))}
          {retryableSales.map((sale) => (
            <Text key={sale.id} style={{ color: colors.textSecondary, marginTop: 8 }}>
              {sale.customer} : {sale.syncError}
            </Text>
          ))}
          <TouchableOpacity
            style={[s.primaryButton, { marginTop: 12, opacity: isSyncing ? 0.6 : 1 }]}
            onPress={handleSync}
            disabled={isSyncing}
          >
            <Text style={s.primaryButtonText}>
              {isSyncing ? 'Synchronisation...' : 'Synchroniser maintenant'}
            </Text>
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
