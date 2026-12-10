import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BUSINESS_TYPE_LABELS, STAFF_ROLE_LABELS } from '@caisse/types';

import { Badge, Chip, Line } from '../../components/ui';
import { DiscoveredPrinter, scanPrinters, printBytes } from '../../printing/bluetoothPrinter';
import { buildTestTicket } from '../../printing/escpos';
import { useSettingsStore } from '../../state/settingsStore';
import { type CashRegisterInfo, getCashRegisters } from '../../../lib/api';
import { useAuth, useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { colors, sharedStyles as s } from '../../theme/styles';

export default function SettingsScreen() {
  const workspace = useWorkspace();
  const { logout, token } = useAuth();
  const { sales, syncPendingSales, approvePriceConflict } = useData();

  const printer = useSettingsStore((state) => state.printer);
  const paperWidth = useSettingsStore((state) => state.paperWidth);
  const autoPrint = useSettingsStore((state) => state.autoPrint);
  const trainingMode = useSettingsStore((state) => state.trainingMode);
  const register = useSettingsStore((state) => state.register);
  const { setPrinter, setPaperWidth, setAutoPrint, setTrainingMode, setRegister } =
    useSettingsStore.getState();
  const [registers, setRegisters] = useState<CashRegisterInfo[] | null>(null);
  const [registerError, setRegisterError] = useState('');
  const branchId = workspace.branch.id;
  const currentRegister = register && register.branchId === branchId ? register : null;

  const loadRegisters = useCallback(async () => {
    if (!token) return;
    try {
      setRegisterError('');
      const rows = (await getCashRegisters(token)).filter((row) => row.isActive);
      setRegisters(rows);
      // Caisse désactivée ou supprimée entre-temps : on oublie le choix.
      if (currentRegister && !rows.some((row) => row.id === currentRegister.id)) setRegister(null);
    } catch (error) {
      setRegisterError(error instanceof Error ? error.message : 'Caisses indisponibles.');
    }
  }, [token, currentRegister, setRegister]);

  useEffect(() => {
    void loadRegisters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  const [scanning, setScanning] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredPrinter[]>([]);
  const [printing, setPrinting] = useState(false);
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

  const searchPrinters = async () => {
    setDiscovered([]);
    setScanning(true);
    try {
      await scanPrinters((found) =>
        setDiscovered((current) =>
          [...current.filter((item) => item.id !== found.id), found].sort(
            (left, right) => (right.rssi ?? -200) - (left.rssi ?? -200),
          ),
        ),
      );
    } catch (error) {
      Alert.alert('Bluetooth', error instanceof Error ? error.message : 'Recherche impossible.');
    } finally {
      setScanning(false);
    }
  };

  const testPrint = async () => {
    if (!printer) {
      Alert.alert('Imprimante', 'Choisissez d’abord une imprimante Bluetooth.');
      return;
    }
    setPrinting(true);
    try {
      await printBytes(printer.id, buildTestTicket(paperWidth, printer.name));
      Alert.alert('Imprimante', 'Ticket de test envoyé.');
    } catch (error) {
      Alert.alert('Imprimante', error instanceof Error ? error.message : 'Impression impossible.');
    } finally {
      setPrinting(false);
    }
  };

  const toggleTrainingMode = (enabled: boolean) => {
    if (!enabled) {
      setTrainingMode(false);
      return;
    }
    Alert.alert(
      'Mode formation',
      'Les tickets émis seront marqués « SANS VALEUR FISCALE » : aucune vente, aucun paiement ni mouvement de stock ne sera enregistré. Ils restent tracés dans le journal fiscal. N’encaissez jamais un vrai client dans ce mode.',
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Activer', onPress: () => setTrainingMode(true) },
      ],
    );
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
    <SafeAreaView edges={['top', 'left', 'right']} style={s.container}>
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
          <Text style={s.sectionTitle}>Imprimante Bluetooth</Text>
          <Text style={{ color: colors.textSecondary, marginBottom: 8 }}>
            {printer ? `Imprimante choisie : ${printer.name}` : 'Aucune imprimante choisie.'}
          </Text>
          <TouchableOpacity
            style={s.secondaryButton}
            onPress={() => void searchPrinters()}
            disabled={scanning}
          >
            <Text style={s.secondaryButtonText}>
              {scanning ? 'Recherche en cours…' : 'Rechercher des imprimantes'}
            </Text>
          </TouchableOpacity>
          {scanning ? <ActivityIndicator style={{ marginTop: 8 }} /> : null}
          {discovered.map((device) => (
            <TouchableOpacity
              key={device.id}
              onPress={() => setPrinter({ id: device.id, name: device.name })}
              style={{
                paddingVertical: 10,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
              }}
            >
              <Text style={{ color: colors.textPrimary, fontWeight: printer?.id === device.id ? '700' : '400' }}>
                {printer?.id === device.id ? '✓ ' : ''}
                {device.name}
              </Text>
              <Text style={{ color: colors.textSecondary }}>
                {device.rssi !== null ? `${device.rssi} dBm` : ''}
              </Text>
            </TouchableOpacity>
          ))}
          <Text style={[s.subtitle, { marginTop: 12, marginBottom: 6 }]}>Largeur du papier</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip label="58 mm" active={paperWidth === 32} onPress={() => setPaperWidth(32)} />
            <Chip label="80 mm" active={paperWidth === 48} onPress={() => setPaperWidth(48)} />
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
            <Text style={{ color: colors.textPrimary, flex: 1 }}>
              Imprimer automatiquement après chaque vente
            </Text>
            <Switch value={autoPrint} onValueChange={setAutoPrint} />
          </View>
          <TouchableOpacity
            style={s.secondaryButton}
            onPress={() => void testPrint()}
            disabled={printing}
          >
            <Text style={s.secondaryButtonText}>
              {printing ? 'Impression…' : 'Imprimer un ticket de test'}
            </Text>
          </TouchableOpacity>
          {printer ? (
            <TouchableOpacity style={{ marginTop: 10 }} onPress={() => setPrinter(null)}>
              <Text style={{ color: colors.danger, textAlign: 'center' }}>Oublier cette imprimante</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Caisse de ce téléphone</Text>
          <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>
            Chaque caisse a son journal, sa numérotation, son tiroir et sa clôture Z.
          </Text>
          {registers === null ? (
            registerError ? (
              <Text style={{ color: colors.danger }}>{registerError}</Text>
            ) : (
              <ActivityIndicator />
            )
          ) : registers.length <= 1 ? (
            <Text style={{ color: colors.textPrimary }}>
              {registers[0] ? `${registers[0].name} · ${registers[0].code}` : 'Caisse principale'} (seule
              caisse de l’établissement)
            </Text>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {registers.map((row) => (
                <Chip
                  key={row.id}
                  label={`${row.name} · ${row.code}`}
                  active={currentRegister?.id === row.id}
                  onPress={() =>
                    setRegister({ id: row.id, name: row.name, code: row.code, branchId })
                  }
                />
              ))}
            </View>
          )}
          {registers && registers.length > 1 && !currentRegister ? (
            <Text style={{ color: colors.danger, marginTop: 8 }}>
              Choisissez la caisse de ce téléphone avant d’encaisser.
            </Text>
          ) : null}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Mode formation</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.textPrimary, flex: 1 }}>
              Former un employé sans enregistrer de vente
            </Text>
            <Switch value={trainingMode} onValueChange={toggleTrainingMode} />
          </View>
          <Text style={{ color: colors.textSecondary, marginTop: 8 }}>
            Tickets « sans valeur fiscale », tracés dans le journal et comptés dans la clôture Z.
            Le mode se désactive au redémarrage de l’application.
          </Text>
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
