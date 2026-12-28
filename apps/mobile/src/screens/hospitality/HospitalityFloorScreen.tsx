import { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StatusBar,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BUSINESS_TYPE_LABELS } from '@caisse/types';

import ReceiptModal from '../../components/ReceiptModal';
import { PaymentPanel, usePayment } from '../../components/PaymentPanel';
import { Badge, FilterChips, Line, QtyStepper } from '../../components/ui';
import { useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { useSettingsStore } from '../../state/settingsStore';
import { colors, sharedStyles as s } from '../../theme/styles';
import type { Product, SaleRecord } from '../../types';
import {
  formatTND,
  round3,
  sellingPrice,
} from '../../utils/format';

type OrderLine = {
  id: string;
  productId: number | null;
  name: string;
  price: number;
  qty: number;
  sent: number;
};

export default function HospitalityFloorScreen() {
  const workspace = useWorkspace();
  const {
    products,
    tables,
    hospitalityLoading,
    hospitalityError,
    refreshHospitality,
    updateHospitalityOrderItems,
    cancelHospitalityOrder,
    closeHospitalityOrder,
    sendKitchenTicket,
  } = useData();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [category, setCategory] = useState('Tous');
  const [submitting, setSubmitting] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [receipt, setReceipt] = useState<SaleRecord | null>(null);

  const activeTable = tables.find((t) => t.id === activeId) ?? null;
  const lines = useMemo(
    () =>
      activeTable?.activeOrder?.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        name: item.productName,
        price: item.unitPrice,
        qty: item.quantity,
        sent: item.sentQuantity,
      })) ?? [],
    [activeTable],
  );
  const total = useMemo(() => round3(lines.reduce((sum, l) => sum + l.price * l.qty, 0)), [lines]);
  const payment = usePayment(total);
  const unsentCount = lines.reduce((sum, l) => sum + (l.qty - l.sent), 0);

  const categories = useMemo(
    () => [
      'Tous',
      ...Array.from(new Set(products.map((p) => p.category).filter((c): c is string => !!c))),
    ],
    [products],
  );
  const menu = category === 'Tous' ? products : products.filter((p) => p.category === category);

  const freeCount = tables.filter((table) => !table.activeOrder).length;

  const persistLines = async (tableId: string, updatedLines: OrderLine[]) => {
    if (updating) return;
    setUpdating(true);
    try {
      await updateHospitalityOrderItems(
        tableId,
        updatedLines.flatMap((line) =>
          line.productId === null ? [] : [{ productId: line.productId, quantity: line.qty }],
        ),
      );
    } catch (error) {
      Alert.alert(
        'Commande non mise à jour',
        error instanceof Error ? error.message : 'Impossible d’enregistrer la commande.',
      );
    } finally {
      setUpdating(false);
    }
  };

  const selectTable = (id: string) => {
    // Le règlement saisi appartient à la table quittée.
    payment.reset();
    setActiveId((current) => (current === id ? null : id));
  };

  const addToTicket = (product: Product) => {
    if (!activeTable) return;
    const existing = lines.find((line) => line.productId === product.id);
    const updatedLines = existing
      ? lines.map((line) => (line.productId === product.id ? { ...line, qty: line.qty + 1 } : line))
      : [
          ...lines,
          {
            id: `new-${product.id}`,
            productId: product.id,
            name: product.name,
            price: sellingPrice(product, new Date()),
            qty: 1,
            sent: 0,
          },
        ];
    void persistLines(activeTable.id, updatedLines);
  };

  const changeQty = (line: OrderLine, delta: number) => {
    if (!activeTable) return;
    const next = line.qty + delta;
    if (delta < 0 && next < line.sent) {
      Alert.alert(
        'Déjà en cuisine',
        'Cet article a déjà été envoyé en cuisine, il ne peut plus être retiré ici.',
      );
      return;
    }
    const updatedLines =
      next <= 0
        ? lines.filter((currentLine) => currentLine.id !== line.id)
        : lines.map((currentLine) =>
            currentLine.id === line.id ? { ...currentLine, qty: next } : currentLine,
          );
    void persistLines(activeTable.id, updatedLines);
  };

  const sendToKitchen = async () => {
    if (!activeTable?.activeOrder || unsentCount === 0) return;
    try {
      await sendKitchenTicket(activeTable.activeOrder.id);
      Alert.alert('Cuisine', `Commande envoyée pour ${activeTable.label}.`);
    } catch (error) {
      Alert.alert(
        'Envoi impossible',
        error instanceof Error ? error.message : 'Impossible d’envoyer la commande en cuisine.',
      );
    }
  };

  const releaseEmptyTable = async () => {
    if (!activeTable?.activeOrder) return;
    try {
      await cancelHospitalityOrder(activeTable.activeOrder.id);
      setActiveId(null);
    } catch (error) {
      Alert.alert(
        'Libération impossible',
        error instanceof Error ? error.message : 'Impossible de libérer la table.',
      );
    }
  };

  const trainingMode = useSettingsStore((state) => state.trainingMode);

  const doClose = async () => {
    if (!activeTable?.activeOrder || !lines.length || submitting) return;
    setSubmitting(true);
    try {
      const savedSale = await closeHospitalityOrder(activeTable.activeOrder.id, {
        payments: payment.parts.map(({ code, amount, reference }) => ({
          code,
          amount,
          ...(reference ? { reference } : {}),
        })),
        amountReceived: payment.amountReceived,
      });
      setActiveId(null);
      payment.reset();
      setReceipt(savedSale);
    } catch (error) {
      Alert.alert(
        'Encaissement impossible',
        error instanceof Error
          ? error.message
          : 'La vente n’a pas été enregistrée. La commande reste ouverte.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const closeTable = () => {
    if (!activeTable?.activeOrder) return;
    if (useSettingsStore.getState().trainingMode) {
      // Une table encaissée crée une vraie vente : interdit en mode formation.
      Alert.alert(
        'Mode formation actif',
        'L’encaissement d’une table enregistre une vraie vente. Utilisez l’écran Caisse pour les tickets de formation, ou désactivez le mode formation dans les Réglages.',
      );
      return;
    }
    if (payment.error) {
      Alert.alert('Paiement', payment.error);
      return;
    }
    if (unsentCount > 0) {
      Alert.alert(
        'Articles non envoyés',
        "Certains articles n'ont pas été envoyés en cuisine. Encaisser quand même ?",
        [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Encaisser', onPress: doClose },
        ],
      );
      return;
    }
    Alert.alert('Encaisser la table', 
      `Encaisser ${formatTND(total)} (${payment.parts.map((part) => part.label).join(' + ')}) ?`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Confirmer', onPress: doClose },
    ]);
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={s.container}>
      <StatusBar barStyle="dark-content" />
      {trainingMode ? (
        <View style={{ backgroundColor: '#b45309', paddingVertical: 6, paddingHorizontal: 16 }}>
          <Text style={{ color: '#fff', fontWeight: '800', textAlign: 'center' }}>
            MODE FORMATION · encaissement des tables bloqué
          </Text>
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={s.card}>
          <Text style={s.eyebrow}>{BUSINESS_TYPE_LABELS[workspace.businessType]}</Text>
          <Text style={s.title}>{workspace.company.name}</Text>
          <Text style={s.subtitle}>
            {workspace.branch.name} ·{' '}
            {activeTable ? `Table ${activeTable.label}` : 'Sélectionnez une table'}
          </Text>
          <Text style={[s.subtitle, { marginTop: 4 }]}>
            {freeCount} libre(s) · {tables.length - freeCount} occupée(s)
          </Text>
        </View>

        {hospitalityError ? (
          <View style={[s.card, { marginTop: 12 }]}>
            <Text style={{ color: colors.danger }}>{hospitalityError}</Text>
            <TouchableOpacity onPress={() => void refreshHospitality()} style={{ marginTop: 8 }}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>Réessayer</Text>
            </TouchableOpacity>
          </View>
        ) : hospitalityLoading && tables.length === 0 ? (
          <Text style={[s.subtitle, { marginTop: 16 }]}>Chargement du plan de salle…</Text>
        ) : null}

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Plan de salle</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {tables.map((table) => {
              const selected = activeId === table.id;
              const occupied = table.activeOrder !== null;
              const tableTotal =
                table.activeOrder?.items.reduce(
                  (sum, item) => sum + item.unitPrice * item.quantity,
                  0,
                ) ?? 0;
              return (
                <TouchableOpacity
                  key={table.id}
                  onPress={() => selectTable(table.id)}
                  style={{
                    width: '23%',
                    minWidth: 72,
                    paddingVertical: 14,
                    borderRadius: 12,
                    alignItems: 'center',
                    backgroundColor: selected
                      ? colors.primary
                      : occupied
                        ? colors.dangerBg
                        : colors.chipBg,
                  }}
                >
                  <Text
                    style={{
                      fontWeight: '800',
                      color: selected ? '#fff' : occupied ? colors.danger : colors.chipText,
                    }}
                  >
                    {table.label}
                  </Text>
                  <Text
                    style={{ fontSize: 11, color: selected ? '#dbeafe' : colors.textSecondary }}
                  >
                    {tableTotal > 0 ? formatTND(tableTotal) : `${table.seats} pl.`}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {tables.length === 0 && !hospitalityLoading && !hospitalityError ? (
            <Text style={[s.subtitle, { marginTop: 8 }]}>Aucune table configurée.</Text>
          ) : null}
        </View>

        {activeTable ? (
          <>
            <View style={[s.card, { marginTop: 16 }]}>
              <Text style={s.sectionTitle}>Carte</Text>
              {categories.length > 2 ? (
                <FilterChips options={categories} value={category} onChange={setCategory} />
              ) : null}
              {menu.map((product) => (
                <TouchableOpacity
                  key={product.id}
                  onPress={() => addToTicket(product)}
                  disabled={updating}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    paddingVertical: 12,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                  }}
                >
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
                    {product.name}
                  </Text>
                  <Text style={{ color: colors.textSecondary }}>
                    {formatTND(sellingPrice(product, new Date()))}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View
              pointerEvents={updating ? 'none' : 'auto'}
              style={[s.card, { marginTop: 16, opacity: updating ? 0.6 : 1 }]}
            >
              <Text style={s.sectionTitle}>Ticket {activeTable.label}</Text>
              {lines.length === 0 ? (
                <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>
                  Aucun article.
                </Text>
              ) : (
                lines.map((line) => (
                  <View
                    key={line.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingVertical: 6,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>
                        {line.name}
                      </Text>
                      {line.sent >= line.qty ? (
                        <Badge label="En cuisine" kind="success" />
                      ) : line.sent > 0 ? (
                        <Badge label={`${line.qty - line.sent} à envoyer`} kind="warning" />
                      ) : (
                        <Badge label="À envoyer" kind="neutral" />
                      )}
                    </View>
                    <QtyStepper
                      qty={line.qty}
                      onMinus={() => changeQty(line, -1)}
                      onPlus={() => changeQty(line, 1)}
                    />
                    <Text style={{ fontWeight: '700', minWidth: 76, textAlign: 'right' }}>
                      {formatTND(line.price * line.qty)}
                    </Text>
                  </View>
                ))
              )}
              <Line label="Total" value={formatTND(total)} bold />
            </View>

            {lines.length > 0 ? (
              <View style={[s.card, { marginTop: 16 }]}>
                <Text style={s.sectionTitle}>Paiement</Text>
                <PaymentPanel payment={payment} />
              </View>
            ) : null}

            <TouchableOpacity
              style={[s.secondaryButton, { marginTop: 16, opacity: unsentCount ? 1 : 0.5 }]}
              onPress={sendToKitchen}
              disabled={!unsentCount || updating || submitting}
            >
              <Text style={s.secondaryButtonText}>
                {unsentCount ? `Envoyer en cuisine (${unsentCount})` : 'Tout est envoyé en cuisine'}
              </Text>
            </TouchableOpacity>

            {lines.length > 0 ? (
              <TouchableOpacity
                style={[s.primaryButton, { marginTop: 10, opacity: submitting ? 0.5 : 1 }]}
                onPress={closeTable}
                disabled={submitting || updating}
              >
                <Text style={s.primaryButtonText}>Encaisser {formatTND(total)} et libérer</Text>
              </TouchableOpacity>
            ) : activeTable.activeOrder ? (
              <TouchableOpacity
                style={[s.primaryButton, { marginTop: 10 }]}
                onPress={releaseEmptyTable}
              >
                <Text style={s.primaryButtonText}>Libérer la table</Text>
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      <ReceiptModal
        sale={receipt}
        companyName={workspace.company.name}
        onClose={() => setReceipt(null)}
      />
    </SafeAreaView>
  );
}
