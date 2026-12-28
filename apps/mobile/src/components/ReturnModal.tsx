import { returnAmount } from '@caisse/types';
import { useState } from 'react';
import { Modal, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';

import type { RefundPayload } from '../../lib/api';
import { usePosConfigStore } from '../state/posConfigStore';
import { colors, sharedStyles as s } from '../theme/styles';
import type { SaleRecord } from '../types';
import { formatQty, formatTND, isMeasured, parseDecimal, round3 } from '../utils/format';
import { createSaleId } from '../utils/sales';
import { Chip, QtyStepper } from './ui';

/** Retour d'une partie ou de la totalité des articles d'une vente. */
export default function ReturnModal({
  sale,
  onClose,
  onSubmit,
}: {
  sale: SaleRecord;
  onClose: () => void;
  onSubmit: (input: RefundPayload) => Promise<void>;
}) {
  // Le même identifiant est renvoyé après une coupure : on ne rembourse qu'une fois.
  const [id] = useState(createSaleId);
  const modes = usePosConfigStore((state) => state.config.paymentModes);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [paymentCode, setPaymentCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = sale.items.flatMap((item) => {
    const remaining = round3(item.qty - (item.returnedQuantity ?? 0));
    return item.saleItemId && remaining > 0 ? [{ ...item, id: item.saleItemId, remaining }] : [];
  });
  const lines = items.flatMap((item) => {
    const quantity = round3(parseDecimal(quantities[item.id] ?? '0') || 0);
    return quantity > 0 ? [{ item, quantity }] : [];
  });
  const tooMany = lines.find((line) => line.quantity > line.item.remaining);
  const amount = round3(
    lines.reduce(
      (sum, { item, quantity }) =>
        sum +
        returnAmount(
          {
            unitPrice: item.price,
            quantity: item.qty,
            lineTotal: round3(item.price * item.qty),
            netTotal: item.netTotal,
            returnedQuantity: item.returnedQuantity,
          },
          quantity,
        ),
      0,
    ),
  );

  const setQuantity = (itemId: string, value: string) =>
    setQuantities((current) => ({ ...current, [itemId]: value }));

  const submit = async () => {
    if (!lines.length) return setError('Choisissez au moins un article à retourner.');
    if (tooMany) {
      return setError(
        `« ${tooMany.item.name} » : au plus ${formatQty(tooMany.item.remaining, tooMany.item.unit)}.`,
      );
    }
    if (!reason.trim()) return setError('Indiquez le motif du retour.');
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        id,
        reason: reason.trim(),
        lines: lines.map(({ item, quantity }) => ({
          itemId: item.id,
          quantity,
          restock: !damaged[item.id],
        })),
        ...(paymentCode ? { paymentCode } : {}),
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Impossible d’enregistrer le retour.');
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View
        style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.45)' }}
      >
        <View style={[s.card, { maxHeight: '92%', width: '100%', maxWidth: 520, alignSelf: 'center' }]}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={s.sectionTitle}>Retour d’articles</Text>
            <View style={{ flexDirection: 'row', marginBottom: 8 }}>
              <Chip
                label="Tout retourner"
                active={false}
                onPress={() =>
                  setQuantities(
                    Object.fromEntries(items.map((item) => [item.id, String(item.remaining)])),
                  )
                }
              />
            </View>
            {items.map((item) => {
              const value = quantities[item.id] ?? '';
              const quantity = parseDecimal(value) || 0;
              return (
                <View
                  key={item.id}
                  style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{item.name}</Text>
                      <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                        Au plus {formatQty(item.remaining, item.unit)}
                      </Text>
                    </View>
                    {isMeasured(item.unit) ? (
                      <TextInput
                        accessibilityLabel={`Quantité retournée de ${item.name}`}
                        style={[s.input, { width: 110, marginBottom: 0 }]}
                        placeholder="0,000"
                        value={value}
                        onChangeText={(next) => setQuantity(item.id, next)}
                        keyboardType="decimal-pad"
                      />
                    ) : (
                      <QtyStepper
                        qty={quantity}
                        onMinus={() => setQuantity(item.id, String(Math.max(0, quantity - 1)))}
                        onPlus={() =>
                          setQuantity(item.id, String(Math.min(item.remaining, quantity + 1)))
                        }
                      />
                    )}
                  </View>
                  {quantity > 0 ? (
                    <View style={{ flexDirection: 'row', marginTop: 6 }}>
                      <Chip
                        label={damaged[item.id] ? '✓ Abîmé, hors stock' : 'Abîmé ?'}
                        active={damaged[item.id] === true}
                        onPress={() =>
                          setDamaged((current) => ({ ...current, [item.id]: !current[item.id] }))
                        }
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
            <Text style={{ color: colors.textPrimary, fontWeight: '700', marginVertical: 8 }}>
              Rendu en
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <Chip
                label="Comme à la vente"
                active={paymentCode === null}
                onPress={() => setPaymentCode(null)}
              />
              {modes.map((mode) => (
                <Chip
                  key={mode.code}
                  label={mode.name}
                  active={paymentCode === mode.code}
                  onPress={() => setPaymentCode(mode.code)}
                />
              ))}
            </View>
            <TextInput
              style={s.input}
              placeholder="Motif obligatoire"
              value={reason}
              onChangeText={setReason}
              maxLength={500}
              multiline
            />
            {error ? <Text style={{ color: colors.danger, marginTop: 8 }}>{error}</Text> : null}
            <TouchableOpacity
              accessibilityRole="button"
              style={[s.primaryButton, { marginTop: 12, opacity: saving ? 0.6 : 1 }]}
              onPress={() => void submit()}
              disabled={saving}
            >
              <Text style={s.primaryButtonText}>
                {saving ? 'Enregistrement…' : `Rembourser ${formatTND(amount)}`}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              style={[s.secondaryButton, { marginTop: 8 }]}
              onPress={onClose}
              disabled={saving}
            >
              <Text style={s.secondaryButtonText}>Annuler</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
