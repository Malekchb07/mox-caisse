import type { PaymentPart } from '@caisse/types';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { usePosConfigStore } from '../state/posConfigStore';
import { colors } from '../theme/styles';
import type { Client } from '../types';
import { formatTND, parseDecimal, round3 } from '../utils/format';
import { Chip, FilterChips, Line } from './ui';

const QUICK_CASH = [10, 20, 50, 100];
/** Paiements dont on relève le numéro. */
const WITH_REFERENCE = ['voucher', 'cheque', 'store_credit'];
/** Modes réservés à la vente en caisse, pas à l'encaissement d'une table. */
const TILL_ONLY = ['account', 'store_credit'];

type Draft = { code: string; amount: string; reference: string };

/**
 * Saisie du règlement : un mode, ou plusieurs dont un seul peut recevoir le reste.
 * `client` : client choisi, ou undefined là où l'on ne vend ni à crédit ni contre un bon.
 */
export function usePayment(total: number, client?: Client | null) {
  const allModes = usePosConfigStore((state) => state.config.paymentModes);
  const modes =
    client === undefined ? allModes.filter((mode) => !TILL_ONLY.includes(mode.kind)) : allModes;
  const [split, setSplit] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [received, setReceived] = useState('');

  const defaultCode = modes[0]?.code ?? 'cash';
  const known = drafts.filter((draft) => modes.some((mode) => mode.code === draft.code));
  const selected = known.length ? known : [{ code: defaultCode, amount: '', reference: '' }];

  const typed = selected.map((draft) => (split ? parseDecimal(draft.amount) : NaN));
  const remainder = round3(
    total - typed.reduce((sum, amount) => sum + (Number.isNaN(amount) ? 0 : amount), 0),
  );
  const blanks = typed.filter(Number.isNaN).length;
  const parts: PaymentPart[] = selected.map((draft, index) => {
    const mode = modes.find((candidate) => candidate.code === draft.code)!;
    const amount = Number.isNaN(typed[index]) ? remainder : round3(typed[index]!);
    return {
      code: mode?.code ?? 'cash',
      label: mode?.name ?? 'Espèces',
      kind: mode?.kind ?? 'cash',
      amount,
      ...(draft.reference.trim() ? { reference: draft.reference.trim() } : {}),
    };
  });

  const cash = parts.find((part) => part.kind === 'cash');
  const receivedValue = parseDecimal(received);
  const amountReceived = cash && !Number.isNaN(receivedValue) ? round3(receivedValue) : undefined;
  const change = amountReceived === undefined ? null : round3(amountReceived - cash!.amount);

  const onAccount = parts.find((part) => part.kind === 'account');
  const owed = round3((client?.balance ?? 0) + (onAccount?.amount ?? 0));
  const limit = client?.creditLimit ?? null;

  let error: string | null = null;
  if (blanks > 1) error = 'Indiquez le montant de chaque mode de paiement.';
  else if (blanks === 0 && remainder !== 0) {
    error =
      remainder > 0
        ? `Il reste ${formatTND(remainder)} à répartir.`
        : `Les paiements dépassent le total de ${formatTND(-remainder)}.`;
  } else if (parts.length > 1 && parts.some((part) => part.amount <= 0)) {
    error = 'Chaque mode de paiement doit avoir un montant.';
  } else if (parts.some((part) => part.kind === 'store_credit' && !part.reference)) {
    error = 'Scannez ou saisissez le code du bon.';
  } else if (onAccount && !client) {
    error = 'Choisissez un client enregistré pour vendre à crédit.';
  } else if (onAccount && limit !== null && owed > limit) {
    error = `Plafond de crédit dépassé : ${client!.name} devrait ${formatTND(owed)} pour ${formatTND(limit)} au plus.`;
  } else if (change !== null && change < 0) error = `Il manque ${formatTND(-change)} en espèces.`;

  const update = (code: string, patch: Partial<Draft>) =>
    setDrafts(selected.map((draft) => (draft.code === code ? { ...draft, ...patch } : draft)));
  const choose = (code: string) => {
    const draft = { code, amount: '', reference: '' };
    if (!split) setDrafts([draft]);
    else if (!selected.some((item) => item.code === code)) setDrafts([...selected, draft]);
    else if (selected.length > 1) setDrafts(selected.filter((item) => item.code !== code));
  };

  /** Présente un bon : il paie ce qu'il peut, le reste se règle autrement. */
  const applyVoucher = (voucher: { code: string; balance: number }): boolean => {
    const mode = modes.find((candidate) => candidate.kind === 'store_credit');
    if (!mode) return false;
    const covers = voucher.balance >= total;
    const rest = modes.find((candidate) => !TILL_ONLY.includes(candidate.kind))?.code ?? 'cash';
    setSplit(!covers);
    setDrafts([
      { code: mode.code, amount: covers ? '' : voucher.balance.toFixed(3), reference: voucher.code },
      ...(covers ? [] : [{ code: rest, amount: '', reference: '' }]),
    ]);
    return true;
  };

  return {
    parts,
    applyVoucher,
    amountReceived,
    change,
    error,
    reset: () => {
      setSplit(false);
      setDrafts([]);
      setReceived('');
    },
    view: {
      modes,
      split,
      setSplit: (enabled: boolean) => {
        setSplit(enabled);
        if (!enabled) setDrafts(selected.slice(0, 1).map((draft) => ({ ...draft, amount: '' })));
      },
      selected,
      choose,
      update,
      received,
      setReceived,
      cashAmount: cash?.amount ?? null,
      remainder,
    },
  };
}

const input = {
  minHeight: 48,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 12,
  paddingHorizontal: 12,
  color: colors.textPrimary,
};

export function PaymentPanel({ payment }: { payment: ReturnType<typeof usePayment> }) {
  const { view, parts, change, error } = payment;
  return (
    <View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {view.modes.map((mode) => (
          <Chip
            key={mode.code}
            label={mode.name}
            active={view.selected.some((draft) => draft.code === mode.code)}
            onPress={() => view.choose(mode.code)}
          />
        ))}
      </View>
      {view.modes.length > 1 ? (
        <View style={{ flexDirection: 'row', marginTop: 8 }}>
          <Chip
            label={view.split ? '✓ Plusieurs modes' : '+ Payer en plusieurs modes'}
            active={view.split}
            onPress={() => view.setSplit(!view.split)}
          />
        </View>
      ) : null}
      {view.split && view.selected.length === 1 ? (
        <Text style={{ color: colors.textSecondary, marginTop: 8 }}>
          Touchez un second mode pour partager le paiement.
        </Text>
      ) : null}
      {view.selected.map((draft, index) => {
        const part = parts[index]!;
        const withReference = WITH_REFERENCE.includes(part.kind);
        if (!view.split && !withReference) return null;
        return (
          <View key={draft.code} style={{ marginTop: 10 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: '700', marginBottom: 4 }}>
              {part.label}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {view.split ? (
                <TextInput
                  accessibilityLabel={`Montant en ${part.label}`}
                  style={[input, { flex: 1, minWidth: 0 }]}
                  placeholder={part.amount > 0 ? `Reste ${part.amount.toFixed(3)}` : 'Montant'}
                  value={draft.amount}
                  onChangeText={(amount) => view.update(draft.code, { amount })}
                  keyboardType="decimal-pad"
                />
              ) : null}
              {withReference ? (
                <TextInput
                  accessibilityLabel={`Numéro du paiement ${part.label}`}
                  style={[input, { flex: 1, minWidth: 0 }]}
                  placeholder={part.kind === 'store_credit' ? 'Code du bon' : 'Numéro (facultatif)'}
                  value={draft.reference}
                  onChangeText={(reference) => view.update(draft.code, { reference })}
                  maxLength={60}
                  autoCapitalize="characters"
                />
              ) : null}
            </View>
          </View>
        );
      })}
      {view.cashAmount !== null ? (
        <View style={{ marginTop: 10 }}>
          <TextInput
            accessibilityLabel="Montant reçu en espèces"
            style={input}
            placeholder="Espèces reçues (facultatif)"
            value={view.received}
            onChangeText={view.setReceived}
            keyboardType="decimal-pad"
          />
          <FilterChips
            options={['Exact', ...QUICK_CASH.map(String)]}
            value=""
            onChange={(value) =>
              view.setReceived(value === 'Exact' ? view.cashAmount!.toFixed(3) : value)
            }
          />
          {change !== null && change >= 0 ? (
            <Line label="Monnaie à rendre" value={formatTND(change)} bold color="#15803d" />
          ) : null}
        </View>
      ) : null}
      {error ? <Text style={{ color: colors.danger, marginTop: 6 }}>{error}</Text> : null}
    </View>
  );
}
