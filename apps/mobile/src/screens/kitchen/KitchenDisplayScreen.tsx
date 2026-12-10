import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StatusBar,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Badge, EmptyState, FilterChips, type Tone } from '../../components/ui';
import { useData } from '../../context/DataContext';
import { colors, sharedStyles as s } from '../../theme/styles';
import type { KitchenTicketStatus } from '../../types';

const nextStatus: Record<KitchenTicketStatus, KitchenTicketStatus | null> = {
  sent: 'preparing',
  preparing: 'ready',
  ready: null,
};

const statusLabel: Record<KitchenTicketStatus, string> = {
  sent: 'Reçu',
  preparing: 'En préparation',
  ready: 'Prêt',
};

const statusTone: Record<KitchenTicketStatus, Tone> = {
  sent: 'warning',
  preparing: 'neutral',
  ready: 'success',
};

const TABS = ['En cours', 'Prêts'] as const;
type Tab = (typeof TABS)[number];
const LATE_AFTER_MIN = 15;

export default function KitchenDisplayScreen() {
  const { kitchenTickets, hospitalityError, refreshHospitality, updateKitchenTicketStatus } =
    useData();
  const [tab, setTab] = useState<Tab>('En cours');
  const [now, setNow] = useState(Date.now());

  // Rafraîchit les temps d'attente chaque 30 s.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const open = useMemo(
    () =>
      kitchenTickets
        .filter((t) => t.status !== 'ready')
        .sort(
          (a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime(),
        ),
    [kitchenTickets],
  );
  const ready = useMemo(
    () =>
      kitchenTickets
        .filter((t) => t.status === 'ready')
        .slice()
        .reverse(),
    [kitchenTickets],
  );
  const list = tab === 'En cours' ? open : ready;

  const minutesSince = (iso?: string) =>
    iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000)) : null;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={s.container}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {hospitalityError ? (
          <View style={[s.card, { marginBottom: 12 }]}>
            <Text style={{ color: colors.danger }}>{hospitalityError}</Text>
            <TouchableOpacity onPress={() => void refreshHospitality()} style={{ marginTop: 8 }}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>Réessayer</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        <View style={s.card}>
          <Text style={s.eyebrow}>Cuisine</Text>
          <Text style={s.title}>Tickets</Text>
          <Text style={s.subtitle}>
            {open.length} en cours · {ready.length} prêt(s)
          </Text>
        </View>

        <View style={{ marginTop: 12 }}>
          <FilterChips options={TABS} value={tab} onChange={setTab} />
        </View>

        {list.length === 0 ? (
          <EmptyState
            text={
              tab === 'En cours' ? 'Aucun ticket cuisine pour le moment.' : 'Aucun ticket prêt.'
            }
          />
        ) : (
          list.map((ticket) => {
            const following = nextStatus[ticket.status];
            const waited = minutesSince(ticket.createdAt);
            const late = waited !== null && ticket.status !== 'ready' && waited >= LATE_AFTER_MIN;
            return (
              <View
                key={ticket.id}
                style={[
                  s.card,
                  { marginTop: 16 },
                  late ? { borderWidth: 2, borderColor: colors.danger } : null,
                ]}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontWeight: '800', fontSize: 18, color: colors.textPrimary }}>
                    {ticket.tableLabel}
                  </Text>
                  {waited !== null ? (
                    <Text
                      style={{
                        fontWeight: '700',
                        color: late ? colors.danger : colors.textSecondary,
                      }}
                    >
                      {waited} min
                    </Text>
                  ) : null}
                </View>
                <View style={{ marginTop: 6 }}>
                  <Badge
                    label={statusLabel[ticket.status]}
                    kind={late ? 'danger' : statusTone[ticket.status]}
                  />
                </View>
                {ticket.items.map((item) => (
                  <Text
                    key={item.id}
                    style={{ marginTop: 6, color: colors.textPrimary, fontSize: 16 }}
                  >
                    {item.quantity} × {item.productName}
                  </Text>
                ))}
                {following ? (
                  <TouchableOpacity
                    style={[s.primaryButton, { marginTop: 12 }]}
                    onPress={() =>
                      void updateKitchenTicketStatus(ticket.id, following).catch((error: unknown) =>
                        Alert.alert(
                          'Transition impossible',
                          error instanceof Error
                            ? error.message
                            : 'Impossible de mettre à jour le ticket.',
                        ),
                      )
                    }
                  >
                    <Text style={s.primaryButtonText}>
                      {following === 'preparing' ? 'Commencer' : 'Marquer prêt'}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[s.secondaryButton, { marginTop: 12 }]}
                    onPress={() =>
                      void updateKitchenTicketStatus(ticket.id, 'preparing').catch(
                        (error: unknown) =>
                          Alert.alert(
                            'Transition impossible',
                            error instanceof Error
                              ? error.message
                              : 'Impossible de mettre à jour le ticket.',
                          ),
                      )
                    }
                  >
                    <Text style={s.secondaryButtonText}>Remettre en préparation</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
