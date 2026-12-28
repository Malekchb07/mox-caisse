import type { CustomerLoyalty, VoucherView } from '@caisse/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';

import {
  addLoyaltyCard,
  addSubscriptionVisit,
  convertLoyaltyPoints,
  getCustomerLoyalty,
} from '../../lib/api';
import { useAuth } from '../context/AuthContext';
import { colors, sharedStyles as s } from '../theme/styles';
import type { Client } from '../types';
import { formatTND } from '../utils/format';
import { createSaleId } from '../utils/sales';
import { Chip } from './ui';

const readable = (day: string) => day.split('-').reverse().join('/');
const text = { color: colors.textPrimary, marginTop: 8 } as const;

/** Points, bons et abonnements du client choisi. Rien ici n'empêche de vendre hors ligne. */
export function LoyaltyPanel({
  client,
  onVoucher,
  onDiscount,
}: {
  client: Client;
  onVoucher: (voucher: VoucherView) => void;
  /** Remise de l'abonnement en cours, en pour cent. */
  onDiscount: (rate: number) => void;
}) {
  const { token } = useAuth();
  const [view, setView] = useState<CustomerLoyalty | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [card, setCard] = useState('');
  const [busy, setBusy] = useState(false);
  const discount = useRef(onDiscount);
  discount.current = onDiscount;

  const load = useCallback(async () => {
    if (!token) return null;
    const loaded = await getCustomerLoyalty(client.id, token);
    setView(loaded);
    return loaded;
  }, [client.id, token]);

  useEffect(() => {
    let current = true;
    setView(null);
    setError(null);
    load()
      .then((loaded) => {
        if (!current || !loaded) return;
        const rate = Math.max(0, ...loaded.subscriptions.map((row) => row.discountRate ?? 0));
        if (rate > 0) discount.current(rate);
      })
      .catch(() => current && setError('Fidélité indisponible sans connexion.'));
    return () => {
      current = false;
    };
  }, [load]);

  const act = async (action: (session: string) => Promise<unknown>) => {
    if (!token || busy) return;
    setBusy(true);
    try {
      await action(token);
      await load();
    } catch (failure) {
      Alert.alert('Fidélité', failure instanceof Error ? failure.message : 'Opération impossible.');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <Text style={{ color: colors.textSecondary, marginTop: 8 }}>{error}</Text>;
  if (!view) return null;
  const { program, points, vouchers, subscriptions, cards } = view;
  if (!program.isActive && !vouchers.length && !subscriptions.length && !cards.length) return null;
  const canConvert = program.isActive && points >= program.pointsPerVoucher;
  return (
    <View style={{ marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: colors.chipBg }}>
      {program.isActive ? (
        <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>{points} points</Text>
      ) : null}
      {canConvert ? (
        <View style={{ flexDirection: 'row', marginTop: 8 }}>
          <Chip
            label={`Échanger ${program.pointsPerVoucher} points contre ${formatTND(program.voucherValue)}`}
            active
            onPress={() =>
              void act((session) =>
                convertLoyaltyPoints(client.id, { id: createSaleId(), count: 1 }, session),
              )
            }
          />
        </View>
      ) : null}
      {vouchers.map((voucher) => (
        <View key={voucher.id}>
          <Text style={text}>
            Bon de {formatTND(voucher.balance)}
            {voucher.expiresDay ? `, jusqu’au ${readable(voucher.expiresDay)}` : ''}
          </Text>
          <View style={{ flexDirection: 'row', marginTop: 4 }}>
            <Chip label={`Utiliser ${voucher.code}`} active onPress={() => onVoucher(voucher)} />
          </View>
        </View>
      ))}
      {subscriptions.map((row) => (
        <View key={row.id}>
          <Text style={text}>
            {row.name}, jusqu’au {readable(row.endDay)}
            {row.uses === null ? '' : ` · reste ${row.uses - row.used} sur ${row.uses}`}
            {row.discountRate ? ` · remise ${row.discountRate} %` : ''}
          </Text>
          <View style={{ flexDirection: 'row', marginTop: 4 }}>
            <Chip
              label="Noter un passage"
              active
              onPress={() =>
                Alert.alert('Noter un passage', `« ${row.name} » de ${client.name}`, [
                  { text: 'Annuler', style: 'cancel' },
                  {
                    text: 'Valider',
                    onPress: () =>
                      void act((session) => addSubscriptionVisit(row.id, createSaleId(), session)),
                  },
                ])
              }
            />
          </View>
        </View>
      ))}
      {program.isActive && cards.length === 0 ? (
        <TextInput
          accessibilityLabel="Numéro de la carte de fidélité"
          style={[s.input, { marginTop: 8, marginBottom: 0 }]}
          placeholder="Scanner une carte pour ce client"
          value={card}
          onChangeText={setCard}
          onSubmitEditing={() =>
            void act(async (session) => {
              await addLoyaltyCard(client.id, card.trim(), session);
              setCard('');
            })
          }
          maxLength={40}
          autoCapitalize="characters"
        />
      ) : null}
    </View>
  );
}
