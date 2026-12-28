import { useMemo } from 'react';
import { BUSINESS_TYPE_LABELS, STAFF_ROLE_LABELS } from '@caisse/types';
import {
  ScrollView,
  StatusBar,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Badge, Line } from '../../components/ui';
import { useWorkspace } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { colors, sharedStyles as s } from '../../theme/styles';
import {
  formatQty,
  formatTND,
  isToday,
  saleNet,
} from '../../utils/format';

export default function BackofficeHomeScreen() {
  const workspace = useWorkspace();
  const { sales, stockAlerts, stockAlertsError, clients, salesError } = useData();
  const roleLabel = workspace.user.roles.map((role) => STAFF_ROLE_LABELS[role]).join(', ');

  const todaySales = useMemo(
    () =>
      sales.filter(
        (sale) => isToday(sale.date) && sale.status !== 'refunded' && sale.status !== 'cancelled',
      ),
    [sales],
  );
  const revenue = todaySales.reduce((sum, sale) => sum + saleNet(sale), 0);
  const average = todaySales.length ? revenue / todaySales.length : 0;
  const pending = sales.filter((sale) => sale.synced === false).length;
  const recent = useMemo(
    () =>
      [...sales]
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        .slice(0, 5),
    [sales],
  );

  const kpi = (label: string, value: string) => (
    <View style={[s.card, { flex: 1 }]}>
      <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{label}</Text>
      <Text style={{ fontSize: 18, fontWeight: '800', color: colors.textPrimary, marginTop: 6 }}>
        {value}
      </Text>
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={s.container}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {salesError ? (
          <View style={[s.card, { borderColor: colors.danger, borderWidth: 1 }]}>
            <Text style={{ color: colors.danger, fontWeight: '700' }}>{salesError}</Text>
          </View>
        ) : null}
        {stockAlertsError ? (
          <View style={[s.card, { borderColor: colors.border, borderWidth: 1, marginTop: 12 }]}>
            <Text style={{ color: colors.textSecondary }}>{stockAlertsError}</Text>
          </View>
        ) : null}
        <View style={s.card}>
          <Text style={s.eyebrow}>Administration</Text>
          <Text style={s.title}>{workspace.company.name}</Text>
          <Text style={s.subtitle}>
            {BUSINESS_TYPE_LABELS[workspace.businessType]} · {workspace.branch.name}
          </Text>
          <Text style={[s.subtitle, { marginTop: 12 }]}>Connecté en tant que {roleLabel}.</Text>
        </View>

        <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
          {kpi('CA du jour', formatTND(revenue))}
          {kpi('Ventes du jour', String(todaySales.length))}
        </View>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
          {kpi('Ticket moyen', formatTND(average))}
          {kpi('Clients', String(clients.length))}
        </View>

        {pending > 0 ? (
          <View style={[s.card, { marginTop: 16 }]}>
            <Badge label={`${pending} vente(s) à synchroniser (Réglages)`} kind="warning" />
          </View>
        ) : null}

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Stock à surveiller</Text>
          {stockAlerts.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>
              Aucune alerte de stock.
            </Text>
          ) : (
            stockAlerts.map((p) => (
              <View
                key={p.id}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  paddingVertical: 6,
                }}
              >
                <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>{p.name}</Text>
                <Badge
                  label={(p.stock ?? 0) <= 0 ? 'Rupture' : `${formatQty(p.stock ?? 0, p.unit)} restant(s)`}
                  kind={(p.stock ?? 0) <= 0 ? 'danger' : 'warning'}
                />
              </View>
            ))
          )}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Dernières ventes</Text>
          {recent.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>Aucune vente.</Text>
          ) : (
            recent.map((sale) => (
              <Line
                key={sale.id}
                label={`${sale.time} · ${sale.customer}${sale.status === 'refunded' ? ' (remb.)' : ''}`}
                value={formatTND(sale.status === 'refunded' ? sale.total : saleNet(sale))}
              />
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
