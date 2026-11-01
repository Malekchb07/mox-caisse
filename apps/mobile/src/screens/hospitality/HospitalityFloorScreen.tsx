import { useMemo, useState } from 'react';
import {
  Alert,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { BUSINESS_TYPE_LABELS } from '@caisse/types';

import ReceiptModal from '../../components/ReceiptModal';
import { Badge, Chip, FilterChips, Line, QtyStepper } from '../../components/ui';
import { useAuth, useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { colors, sharedStyles as s } from '../../theme/styles';
import type { CartItem, PaymentMethod, Product, SaleRecord } from '../../types';
import { formatTND, round3 } from '../../utils/format';
import { syncSale } from '../../utils/sales';

const paymentMethods: PaymentMethod[] = ['Cash', 'Carte', 'Mobile'];

/** `sent` = quantité déjà envoyée en cuisine pour cette ligne. */
type OrderLine = CartItem & { sent: number };

export default function HospitalityFloorScreen() {
  const workspace = useWorkspace();
  const { token } = useAuth();
  const { products, tables, occupyTable, freeTable, addSale, sendKitchenTicket } = useData();

  const [activeId, setActiveId] = useState<number | null>(null);
  const [orders, setOrders] = useState<Record<number, OrderLine[]>>({});
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [category, setCategory] = useState('Tous');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<SaleRecord | null>(null);

  const activeTable = tables.find((t) => t.id === activeId) ?? null;
  const lines = useMemo(
    () => (activeTable ? (orders[activeTable.id] ?? []) : []),
    [activeTable, orders],
  );
  const total = useMemo(() => round3(lines.reduce((sum, l) => sum + l.price * l.qty, 0)), [lines]);
  const unsentCount = lines.reduce((sum, l) => sum + (l.qty - l.sent), 0);

  const categories = useMemo(
    () => [
      'Tous',
      ...Array.from(new Set(products.map((p) => p.category).filter((c): c is string => !!c))),
    ],
    [products],
  );
  const menu = category === 'Tous' ? products : products.filter((p) => p.category === category);

  const freeCount = tables.filter((t) => t.status === 'free').length;

  const updateLines = (tableId: number, updater: (current: OrderLine[]) => OrderLine[]) =>
    setOrders((prev) => ({ ...prev, [tableId]: updater(prev[tableId] ?? []) }));

  const selectTable = (id: number) => setActiveId((current) => (current === id ? null : id));

  const addToTicket = (product: Product) => {
    if (!activeTable) return;
    // La table n'est marquée occupée qu'à la première commande, pas au simple clic.
    if (activeTable.status === 'free') occupyTable(activeTable.id);
    updateLines(activeTable.id, (current) => {
      const existing = current.find((l) => l.id === product.id);
      if (existing) return current.map((l) => (l.id === product.id ? { ...l, qty: l.qty + 1 } : l));
      return [...current, { ...product, qty: 1, sent: 0 }];
    });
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
    updateLines(activeTable.id, (current) =>
      next <= 0
        ? current.filter((l) => l.id !== line.id)
        : current.map((l) => (l.id === line.id ? { ...l, qty: next } : l)),
    );
  };

  const sendToKitchen = () => {
    if (!activeTable || unsentCount === 0) return;
    const items = lines
      .filter((l) => l.qty > l.sent)
      .map((l) => ({ productId: l.id, name: l.name, price: l.price, qty: l.qty - l.sent }));
    sendKitchenTicket(activeTable.label, items);
    updateLines(activeTable.id, (current) => current.map((l) => ({ ...l, sent: l.qty })));
    Alert.alert('Cuisine', `Commande envoyée pour ${activeTable.label}.`);
  };

  const releaseEmptyTable = () => {
    if (!activeTable) return;
    freeTable(activeTable.id);
    setOrders((prev) => {
      const next = { ...prev };
      delete next[activeTable.id];
      return next;
    });
    setActiveId(null);
  };

  const doClose = async () => {
    if (!activeTable || !lines.length || submitting) return;
    setSubmitting(true);
    try {
      const now = new Date();
      const sale: SaleRecord = {
        id: now.getTime(),
        customer: activeTable.label,
        items: lines.map((l) => ({ productId: l.id, name: l.name, price: l.price, qty: l.qty })),
        subtotal: total,
        total,
        paymentMethod: method,
        date: now.toISOString(),
        time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        status: 'completed',
        synced: false,
      };
      sale.synced = await syncSale(sale, {
        companyId: workspace.company.id,
        branchId: workspace.branch.id,
        token,
      });
      addSale(sale);
      freeTable(activeTable.id);
      setOrders((prev) => {
        const next = { ...prev };
        delete next[activeTable.id];
        return next;
      });
      setActiveId(null);
      setMethod('Cash');
      setReceipt(sale);
    } finally {
      setSubmitting(false);
    }
  };

  const closeTable = () => {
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
    Alert.alert('Encaisser la table', `Encaisser ${formatTND(total)} (${method}) ?`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Confirmer', onPress: doClose },
    ]);
  };

  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="dark-content" />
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

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Plan de salle</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {tables.map((table) => {
              const selected = activeId === table.id;
              const occupied = table.status === 'occupied';
              const tableTotal = (orders[table.id] ?? []).reduce(
                (sum, l) => sum + l.price * l.qty,
                0,
              );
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
                  <Text style={{ color: colors.textSecondary }}>{formatTND(product.price)}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={[s.card, { marginTop: 16 }]}>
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
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {paymentMethods.map((m) => (
                    <Chip key={m} label={m} active={method === m} onPress={() => setMethod(m)} />
                  ))}
                </View>
              </View>
            ) : null}

            <TouchableOpacity
              style={[s.secondaryButton, { marginTop: 16, opacity: unsentCount ? 1 : 0.5 }]}
              onPress={sendToKitchen}
              disabled={!unsentCount}
            >
              <Text style={s.secondaryButtonText}>
                {unsentCount ? `Envoyer en cuisine (${unsentCount})` : 'Tout est envoyé en cuisine'}
              </Text>
            </TouchableOpacity>

            {lines.length > 0 ? (
              <TouchableOpacity
                style={[s.primaryButton, { marginTop: 10, opacity: submitting ? 0.5 : 1 }]}
                onPress={closeTable}
                disabled={submitting}
              >
                <Text style={s.primaryButtonText}>Encaisser {formatTND(total)} et libérer</Text>
              </TouchableOpacity>
            ) : activeTable.status === 'occupied' ? (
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
