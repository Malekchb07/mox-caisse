import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Badge, FilterChips } from '../../components/ui';
import { useData } from '../../context/DataContext';
import { colors, sharedStyles as s } from '../../theme/styles';
import {
  formatQty,
  formatTND,
  inPeriod,
  lineTotal,
  PERIODS,
  round3,
  saleNet,
  salePayments,
  type Period,
} from '../../utils/format';

function Bar({ ratio }: { ratio: number }) {
  return (
    <View style={{ height: 8, backgroundColor: colors.border, borderRadius: 4 }}>
      <View
        style={{
          height: 8,
          borderRadius: 4,
          backgroundColor: colors.primary,
          width: `${Math.max(2, ratio * 100)}%`,
        }}
      />
    </View>
  );
}

export default function ReportsScreen() {
  const {
    sales: allSales,
    stockAlerts,
    stockAlertsError,
    salesError,
    salesLoading,
    refreshSales,
  } = useData();
  const [period, setPeriod] = useState<Period>("Aujourd'hui");

  const periodSales = useMemo(
    () => allSales.filter((sale) => inPeriod(sale.date, period)),
    [allSales, period],
  );
  const sales = useMemo(
    () => periodSales.filter((sale) => sale.status !== 'refunded' && sale.status !== 'cancelled'),
    [periodSales],
  );
  const refunds = periodSales.filter(
    (sale) => sale.status === 'refunded' || sale.status === 'cancelled',
  ).length;

  const totalRevenue = useMemo(() => sales.reduce((sum, sale) => sum + saleNet(sale), 0), [sales]);
  const totalDiscounts = useMemo(
    () => sales.reduce((sum, sale) => sum + (sale.discount ?? 0), 0),
    [sales],
  );
  const averageTicket = sales.length ? totalRevenue / sales.length : 0;

  const byMethod = useMemo(() => {
    const map = new Map<string, number>();
    const add = (label: string, amount: number) =>
      map.set(label, round3((map.get(label) ?? 0) + amount));
    sales.forEach((sale) => {
      salePayments(sale).forEach((part) => add(part.label, part.amount));
      sale.refunds?.forEach((refund) =>
        refund.payments.forEach((part) => add(part.label, -part.amount)),
      );
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [sales]);

  const byHour = useMemo(() => {
    const map = new Map<number, number>();
    sales.forEach((sale) => {
      const hour = new Date(sale.date).getHours();
      map.set(hour, (map.get(hour) ?? 0) + saleNet(sale));
    });
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [sales]);

  const topProducts = useMemo(() => {
    const map = new Map<string, { qty: number; revenue: number }>();
    sales.forEach((sale) =>
      sale.items.forEach((item) => {
        const current = map.get(item.name) ?? { qty: 0, revenue: 0 };
        map.set(item.name, {
          qty: round3(current.qty + item.qty - (item.returnedQuantity ?? 0)),
          revenue: round3(
            current.revenue + lineTotal(item.price, item.qty - (item.returnedQuantity ?? 0)),
          ),
        });
      }),
    );
    return Array.from(map.entries())
      .sort((a, b) => b[1].revenue - a[1].revenue)
      .slice(0, 5);
  }, [sales]);

  const maxMethod = Math.max(1, ...byMethod.map(([, v]) => v));
  const maxHour = Math.max(1, ...byHour.map(([, v]) => v));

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
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {salesError ? (
          <Text
            onPress={() => void refreshSales()}
            style={{ color: colors.danger, marginBottom: 10 }}
          >
            {salesError} · Touchez pour réessayer
          </Text>
        ) : null}
        {salesLoading ? (
          <Text style={{ color: colors.textSecondary, marginBottom: 10 }}>
            Chargement des ventes…
          </Text>
        ) : null}
        <FilterChips options={PERIODS} value={period} onChange={setPeriod} />

        <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
          {kpi("Chiffre d'affaires", formatTND(totalRevenue))}
          {kpi('Ticket moyen', formatTND(averageTicket))}
        </View>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
          {kpi('Ventes', String(sales.length))}
          {kpi('Remises', formatTND(totalDiscounts))}
        </View>
        {refunds > 0 ? (
          <View style={{ marginTop: 12 }}>
            <Badge
              label={`${refunds} vente(s) annulée(s) ou remboursée(s) exclue(s)`}
              kind="warning"
            />
          </View>
        ) : null}

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Répartition par paiement</Text>
          {byMethod.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>Aucune donnée.</Text>
          ) : (
            byMethod.map(([method, value]) => (
              <View key={method} style={{ marginBottom: 12 }}>
                <View
                  style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}
                >
                  <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>{method}</Text>
                  <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
                    {formatTND(value)}
                  </Text>
                </View>
                <Bar ratio={value / maxMethod} />
              </View>
            ))
          )}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Ventes par heure</Text>
          {byHour.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>Aucune donnée.</Text>
          ) : (
            byHour.map(([hour, value]) => (
              <View
                key={hour}
                style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 }}
              >
                <Text style={{ width: 40, color: colors.textSecondary }}>
                  {String(hour).padStart(2, '0')}h
                </Text>
                <View style={{ flex: 1 }}>
                  <Bar ratio={value / maxHour} />
                </View>
                <Text
                  style={{
                    width: 84,
                    textAlign: 'right',
                    color: colors.textPrimary,
                    fontWeight: '600',
                  }}
                >
                  {formatTND(value)}
                </Text>
              </View>
            ))
          )}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Top produits</Text>
          {topProducts.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>
              Aucune vente enregistrée.
            </Text>
          ) : (
            topProducts.map(([name, data]) => (
              <View
                key={name}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>
                  {name} × {formatQty(data.qty)}
                </Text>
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
                  {formatTND(data.revenue)}
                </Text>
              </View>
            ))
          )}
        </View>

        <View style={[s.card, { marginTop: 16 }]}>
          <Text style={s.sectionTitle}>Alertes stock</Text>
          {stockAlertsError ? (
            <Text style={{ color: colors.danger, marginBottom: 8 }}>{stockAlertsError}</Text>
          ) : null}
          {stockAlerts.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontStyle: 'italic' }}>
              Aucun produit en stock bas.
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
                  label={
                    (p.stock ?? 0) <= 0
                      ? 'Rupture'
                      : `${formatQty(p.stock ?? 0, p.unit)} restant(s)`
                  }
                  kind={(p.stock ?? 0) <= 0 ? 'danger' : 'warning'}
                />
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
