import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  activePromotion,
  BUSINESS_TYPE_LABELS,
  decodeScaleBarcode,
  findScaleProduct,
  isValidEan13,
  scaleQuantity,
  VOUCHER_PREFIX,
  VOUCHER_STATE_LABELS,
  type VoucherView,
} from '@caisse/types';

import ClientPickerModal from '../components/ClientPickerModal';
import { LoyaltyPanel } from '../components/LoyaltyPanel';
import { PaymentPanel, usePayment } from '../components/PaymentPanel';
import ReceiptModal from '../components/ReceiptModal';
import { Badge, Chip, EmptyState, FilterChips, Line, QtyStepper } from '../components/ui';
import { useAuth, useWorkspace } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { colors, sharedStyles as s } from '../theme/styles';
import type { CartItem, Client, Product, SaleRecord } from '../types';
import {
  formatQty,
  formatTND,
  isLowStock,
  isMeasured,
  isToday,
  lineTotal,
  parseDecimal,
  round3,
  saleNet,
  sellingPrice,
  UNIT_SYMBOLS,
} from '../utils/format';
import { createTrainingTicket, deviceRegisterId, getProductImageUrl, getVoucher } from '../../lib/api';
import { printSaleReceipt } from '../printing/printReceipt';
import { usePosConfigStore } from '../state/posConfigStore';
import { useSettingsStore } from '../state/settingsStore';
import { createSaleId } from '../utils/sales';

export default function POSScreen() {
  const workspace = useWorkspace();
  const { token } = useAuth();
  const { products, productsError, productsLoading, refreshProducts, sales, clients, addSale } =
    useData();
  const { width, height } = useWindowDimensions();
  const isWide = width >= 900 && width > height;
  const catalogWidth = isWide ? (width - 48) * 0.64 : width - 32;
  const catalogColumns = Math.max(2, Math.min(4, Math.floor(catalogWidth / 190)));

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Tous');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [client, setClient] = useState<Client | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [discountMode, setDiscountMode] = useState<'TND' | '%'>('TND');
  const [discountInput, setDiscountInput] = useState('');
  /** La remise vient de l'abonnement du client : elle part avec lui. */
  const [memberDiscount, setMemberDiscount] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastSale, setLastSale] = useState<SaleRecord | null>(null);
  const trainingMode = useSettingsStore((state) => state.trainingMode);
  const deviceRegister = useSettingsStore((state) => state.register);
  const registerLabel =
    deviceRegister && deviceRegister.branchId === workspace.branch.id ? deviceRegister.name : null;
  const [weighing, setWeighing] = useState<Product | null>(null);
  const [weightInput, setWeightInput] = useState('');
  const [clock, setClock] = useState(() => new Date());
  const searchRef = useRef<TextInput>(null);

  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const categories = useMemo(
    () => [
      'Tous',
      ...Array.from(
        new Set(
          products.map((product) => product.category).filter((value): value is string => !!value),
        ),
      ),
    ],
    [products],
  );

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products.filter((product) => {
      if (category !== 'Tous' && product.category !== category) return false;
      return (
        !query ||
        product.name.toLowerCase().includes(query) ||
        product.barcode.toLowerCase().includes(query)
      );
    });
  }, [products, search, category]);

  const productRows = useMemo(
    () =>
      Array.from({ length: Math.ceil(filteredProducts.length / catalogColumns) }, (_, index) =>
        filteredProducts.slice(index * catalogColumns, (index + 1) * catalogColumns),
      ),
    [filteredProducts, catalogColumns],
  );

  const todaySales = useMemo(
    () =>
      sales.filter(
        (sale) => isToday(sale.date) && sale.status !== 'refunded' && sale.status !== 'cancelled',
      ),
    [sales],
  );
  const pendingSales = useMemo(() => sales.filter((sale) => sale.synced === false).length, [sales]);
  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + (isMeasured(item.unit) ? 1 : item.qty), 0),
    [cart]);
  const subtotal = useMemo(
    () => round3(cart.reduce((sum, item) => sum + lineTotal(sellingPrice(item, clock), item.qty), 0)),
    [cart, clock],
  );

  const discount = useMemo(() => {
    const raw = parseDecimal(discountInput);
    if (Number.isNaN(raw) || raw <= 0) return 0;
    const value =
      discountMode === '%' ? (subtotal * Math.min(raw, 100)) / 100 : Math.min(raw, subtotal);
    return round3(value);
  }, [discountInput, discountMode, subtotal]);

  const total = round3(Math.max(0, subtotal - discount));
  const payment = usePayment(total, client);
  const { quickKeys, scaleFormats, loyalty } = usePosConfigStore((state) => state.config);
  const quickProducts = quickKeys.flatMap((key) => {
    const product = products.find((candidate) => candidate.id === key.productId);
    return product ? [{ key, product }] : [];
  });

  const openWeighing = (product: Product) => {
    const inCart = cart.find((item) => item.id === product.id)?.qty;
    setWeightInput(inCart ? String(inCart).replace('.', ',') : '');
    setWeighing(product);
  };

  const weight = parseDecimal(weightInput);
  const confirmWeight = () => {
    if (!weighing) return;
    const qty = round3(weight);
    if (!(qty > 0)) {
      Alert.alert('Quantité invalide', 'Saisissez une quantité supérieure à zéro.');
      return;
    }
    if (typeof weighing.stock === 'number' && qty > weighing.stock) {
      Alert.alert(
        'Stock insuffisant',
        `Il ne reste que ${formatQty(weighing.stock, weighing.unit)} de ${weighing.name}.`,
      );
      return;
    }
    setCart((current) =>
      current.some((item) => item.id === weighing.id)
        ? current.map((item) => (item.id === weighing.id ? { ...item, qty } : item))
        : [...current, { ...weighing, qty }],
    );
    setWeighing(null);
  };

  const addToCart = (product: Product) => {
    if (isMeasured(product.unit)) {
      openWeighing(product);
      return;
    }
    const inCart = cart.find((item) => item.id === product.id)?.qty ?? 0;
    if (typeof product.stock === 'number' && inCart >= product.stock) {
      Alert.alert('Stock insuffisant', `Il ne reste que ${product.stock} × ${product.name}.`);
      return;
    }
    setCart((current) => {
      const existing = current.find((item) => item.id === product.id);
      if (existing)
        return current.map((item) =>
          item.id === product.id ? { ...item, qty: item.qty + 1 } : item,
        );
      return [...current, { ...product, qty: 1 }];
    });
  };

  const updateQty = (id: number, delta: number) => {
    const stock = products.find((product) => product.id === id)?.stock;
    const item = cart.find((entry) => entry.id === id);
    if (delta > 0 && item && typeof stock === 'number' && item.qty >= stock) {
      Alert.alert('Stock insuffisant', `Il ne reste que ${stock} en stock.`);
      return;
    }
    setCart((current) =>
      current.flatMap((entry) => {
        if (entry.id !== id) return [entry];
        const nextQty = entry.qty + delta;
        return nextQty > 0 ? [{ ...entry, qty: nextQty }] : [];
      }),
    );
  };

  /** Étiquette de balance : la quantité vient du code, sans pesée à saisir. */
  const addScaleLabel = (barcode: string): boolean => {
    const scanned = decodeScaleBarcode(barcode, scaleFormats);
    if (!scanned) return false;
    const product = findScaleProduct(products, scanned);
    if (!product) {
      Alert.alert('Étiquette de balance', `Aucun article ne porte le code ${scanned.code}.`);
      return true;
    }
    const qty = scaleQuantity(scanned, sellingPrice(product, new Date()));
    if (!(qty > 0) || (!isMeasured(product.unit) && !Number.isInteger(qty))) {
      Alert.alert(
        'Étiquette de balance',
        isMeasured(product.unit)
          ? 'Cette étiquette ne porte aucune quantité.'
          : `« ${product.name} » se vend à la pièce : choisissez l’unité « kg » dans sa fiche.`,
      );
      return true;
    }
    const nextQty = round3((cart.find((item) => item.id === product.id)?.qty ?? 0) + qty);
    if (typeof product.stock === 'number' && nextQty > product.stock) {
      Alert.alert(
        'Stock insuffisant',
        `Il ne reste que ${formatQty(product.stock, product.unit)} de ${product.name}.`,
      );
      return true;
    }
    setCart((current) =>
      current.some((item) => item.id === product.id)
        ? current.map((item) => (item.id === product.id ? { ...item, qty: nextQty } : item))
        : [...current, { ...product, qty: nextQty }],
    );
    return true;
  };

  const chooseClient = (next: Client | null) => {
    if (memberDiscount && next?.id !== client?.id) {
      setDiscountInput('');
      setMemberDiscount(false);
    }
    setClient(next);
  };

  const applyVoucher = (voucher: VoucherView) => {
    if (voucher.state !== 'open') {
      Alert.alert('Bon d’achat', `Ce bon n’est plus utilisable (${VOUCHER_STATE_LABELS[voucher.state].toLowerCase()}).`);
    } else if (!(total > 0)) {
      Alert.alert('Bon d’achat', 'Ajoutez d’abord les articles, puis présentez le bon.');
    } else if (!payment.applyVoucher(voucher)) {
      Alert.alert('Bon d’achat', 'Le mode « Bon d’achat » est désactivé dans les réglages de caisse.');
    }
  };

  const scanVoucher = async (code: string) => {
    try {
      if (token) applyVoucher(await getVoucher(code, token));
    } catch (error) {
      Alert.alert('Bon d’achat', error instanceof Error ? error.message : 'Bon introuvable.');
    }
  };

  /** Le bon est vérifié au moment de payer : deux caisses ne le dépensent pas deux fois. */
  const checkVoucher = async (): Promise<string | null> => {
    const part = payment.parts.find((candidate) => candidate.kind === 'store_credit');
    if (!part || !token) return null;
    try {
      const voucher = await getVoucher(part.reference ?? '', token);
      if (voucher.state !== 'open') {
        return `Ce bon n’est plus utilisable (${VOUCHER_STATE_LABELS[voucher.state].toLowerCase()}).`;
      }
      return part.amount > voucher.balance
        ? `Il ne reste que ${formatTND(voucher.balance)} sur ce bon.`
        : null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Un bon demande une connexion au serveur.';
    }
  };

  const handleSearchSubmit = () => {
    const barcode = search.trim();
    if (!barcode) return;
    const match = products.find((product) => product.barcode === barcode);
    const holder = clients.find((candidate) =>
      candidate.cards?.includes(barcode.toUpperCase()),
    );
    if (match) {
      addToCart(match);
      setSearch('');
    } else if (holder) {
      chooseClient(holder);
      setSearch('');
    } else if (barcode.startsWith(VOUCHER_PREFIX) && isValidEan13(barcode)) {
      setSearch('');
      void scanVoucher(barcode);
    } else if (addScaleLabel(barcode)) setSearch('');
  };

  const resetSale = () => {
    setCart([]);
    setClient(null);
    setDiscountInput('');
    setMemberDiscount(false);
    payment.reset();
  };

  const confirmClear = () => {
    if (!cart.length) return;
    Alert.alert('Vider le panier', 'Supprimer tous les articles ?', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Vider', style: 'destructive', onPress: resetSale },
    ]);
  };

  const autoPrint = (printed: SaleRecord, recordId?: string) => {
    const settings = useSettingsStore.getState();
    if (!settings.autoPrint || !settings.printer || !token) return;
    printSaleReceipt(printed, workspace.company.name, token, recordId).catch((error: unknown) =>
      Alert.alert(
        'Impression',
        `${error instanceof Error ? error.message : 'Impression impossible.'} La vente est bien enregistrée.`,
      ),
    );
  };

  const validateSale = async () => {
    if (!cart.length || submitting) return;
    if (payment.error) {
      Alert.alert('Paiement', payment.error);
      return;
    }
    const now = new Date();
    if (cart.some((item) => sellingPrice(item, now) !== sellingPrice(item, clock))) {
      // Une promotion vient de commencer ou de finir : le client doit voir le nouveau total.
      setClock(now);
      Alert.alert('Prix mis à jour', 'Une promotion vient de changer. Vérifiez le total.');
      return;
    }

    if (!client && cart.some((item) => loyalty.subscriptionProductIds.includes(item.id))) {
      Alert.alert('Abonnement', 'Choisissez le client à qui vendre cet abonnement.');
      return;
    }

    setSubmitting(true);
    const voucherProblem = trainingMode ? null : await checkVoucher();
    if (voucherProblem) {
      setSubmitting(false);
      Alert.alert('Bon d’achat', voucherProblem);
      return;
    }
    const sale: SaleRecord = {
      id: createSaleId(),
      customer: client?.name ?? 'Client comptoir',
      clientId: client?.id,
      items: cart.map((item) => ({
        productId: item.id,
        name: item.name,
        price: sellingPrice(item, now),
        qty: item.qty,
        unit: item.unit,
        taxRate: item.taxRate,
      })),
      subtotal,
      discount: discount || undefined,
      total,
      payments: payment.parts,
      amountReceived: payment.amountReceived,
      change: payment.change || undefined,
      date: now.toISOString(),
      time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: 'completed',
      synced: false,
      ...(deviceRegisterId() ? { registerId: deviceRegisterId() ?? undefined } : {}),
    };

    if (trainingMode) {
      try {
        if (!token) throw new Error('Session expirée : reconnectez-vous.');
        const ticket = await createTrainingTicket(
          {
            items: cart.map((item) => ({ productId: item.id, quantity: item.qty })),
            discount: discount || 0,
            paymentMethod: payment.parts.length > 1 ? 'mixed' : payment.parts[0]!.kind,
            amountReceived: payment.parts.length > 1 ? undefined : payment.amountReceived,
          },
          token,
        );
        const trainingSale: SaleRecord = {
          ...sale,
          customer: 'Formation',
          synced: true,
          fiscalTickets: [ticket],
        };
        resetSale();
        setCartOpen(false);
        setLastSale(trainingSale);
        autoPrint(trainingSale, ticket.recordId);
      } catch (error) {
        Alert.alert(
          'Mode formation',
          error instanceof Error
            ? error.message
            : 'Le ticket de formation nécessite une connexion au serveur.',
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    try {
      const savedSale = await addSale(sale);
      resetSale();
      setCartOpen(false);
      setLastSale(savedSale);
      autoPrint(savedSale);
      if (!savedSale.synced) {
        Alert.alert(
          savedSale.priceConflict ? 'Vérification requise' : 'Vente enregistrée hors ligne',
          savedSale.syncError ??
            'La vente est conservée sur cet appareil et sera synchronisée dès que possible.',
        );
      }
    } catch (error) {
      Alert.alert(
        'Vente non enregistrée',
        error instanceof Error
          ? error.message
          : 'La vente n’a pas pu être enregistrée sur cet appareil. Le panier est conservé.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const renderCartPanel = (inModal = false) => (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.card,
        borderRadius: inModal ? 0 : 18,
        borderWidth: inModal ? 0 : 1,
        borderColor: colors.border,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          minHeight: 60,
          paddingHorizontal: 16,
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <Text style={{ color: colors.textPrimary, fontSize: 20, fontWeight: '800' }}>
          Panier ({cartCount})
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Vider le panier"
          disabled={!cart.length}
          onPress={confirmClear}
          style={{ minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text
            style={{ color: cart.length ? colors.danger : colors.textSecondary, fontWeight: '700' }}
          >
            Vider
          </Text>
        </TouchableOpacity>
        {inModal ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Fermer le panier"
            onPress={() => setCartOpen(false)}
            style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: colors.textSecondary, fontSize: 24 }}>×</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 14, paddingBottom: 8 }}
        keyboardShouldPersistTaps="handled"
      >
        {cart.length === 0 ? (
          <EmptyState text="Votre panier est vide. Touchez un produit pour commencer." />
        ) : (
          cart.map((item) => (
            <View
              key={item.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 10,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
                gap: 8,
              }}
            >
              <View style={{ flex: 1, minWidth: 80 }}>
                <Text numberOfLines={2} style={{ color: colors.textPrimary, fontWeight: '700' }}>
                  {item.name}
                </Text>
                <Text style={{ color: colors.textSecondary, marginTop: 3 }}>
                  {formatTND(sellingPrice(item, clock))} / {UNIT_SYMBOLS[item.unit ?? 'piece']}
                </Text>
              </View>
              {isMeasured(item.unit) ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Modifier la quantité de ${item.name}`}
                  onPress={() => openWeighing(item)}
                  style={{
                    minHeight: 44,
                    paddingHorizontal: 12,
                    borderRadius: 22,
                    backgroundColor: colors.border,
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
                    {formatQty(item.qty, item.unit)}
                  </Text>
                </TouchableOpacity>
              ) : (
                <QtyStepper
                  qty={item.qty}
                  onMinus={() => updateQty(item.id, -1)}
                  onPlus={() => updateQty(item.id, 1)}
                />
              )}
              <View style={{ width: 88, alignItems: 'flex-end' }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>
                  {formatTND(lineTotal(sellingPrice(item, clock), item.qty))}
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Retirer ${item.name} du panier`}
                  onPress={() => updateQty(item.id, -item.qty)}
                  style={{
                    minWidth: 44,
                    minHeight: 36,
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '700' }}>
                    Retirer
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}

        <View style={{ marginTop: 14 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: '800', marginBottom: 8 }}>
            Client
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            style={{
              minHeight: 48,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 12,
              justifyContent: 'center',
            }}
            onPress={() => setPickerOpen(true)}
          >
            <Text numberOfLines={1} style={{ color: colors.textPrimary, fontWeight: '600' }}>
              {client ? `👤  ${client.name}` : '👤  Client de passage · Choisir'}
            </Text>
          </TouchableOpacity>
          {client ? (
            <LoyaltyPanel
              key={client.id}
              client={client}
              onVoucher={applyVoucher}
              onDiscount={(rate) => {
                if (discountInput) return;
                setDiscountMode('%');
                setDiscountInput(String(rate));
                setMemberDiscount(true);
              }}
            />
          ) : null}
        </View>

        <View style={{ marginTop: 14 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: '800', marginBottom: 8 }}>
            Remise
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TextInput
              accessibilityLabel="Montant ou pourcentage de remise"
              style={{
                flex: 1,
                minHeight: 48,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 12,
                paddingHorizontal: 12,
                color: colors.textPrimary,
              }}
              placeholder="0"
              value={discountInput}
              onChangeText={(value) => {
                setDiscountInput(value);
                setMemberDiscount(false);
              }}
              keyboardType="decimal-pad"
            />
            <Chip
              label="TND"
              active={discountMode === 'TND'}
              onPress={() => setDiscountMode('TND')}
            />
            <Chip label="%" active={discountMode === '%'} onPress={() => setDiscountMode('%')} />
          </View>
          {discount > 0 ? (
            <Text style={{ color: colors.danger, marginTop: 5, fontSize: 12 }}>
              Remise appliquée : -{formatTND(discount)}
            </Text>
          ) : null}
        </View>

        <View style={{ marginTop: 14 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: '800', marginBottom: 8 }}>
            Paiement
          </Text>
          <PaymentPanel payment={payment} />
        </View>
      </ScrollView>

      <View
        style={{
          padding: 16,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          backgroundColor: '#fff',
        }}
      >
        <Line label="Sous-total" value={formatTND(subtotal)} />
        {discount > 0 ? (
          <Line
            label={`Remise (${discountMode === '%' ? `${discountInput}%` : 'montant'})`}
            value={`-${formatTND(discount)}`}
            color={colors.danger}
          />
        ) : null}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginVertical: 10,
          }}
        >
          <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: '800' }}>Total</Text>
          <Text style={{ color: colors.primary, fontSize: 22, fontWeight: '900' }}>
            {formatTND(total)}
          </Text>
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 11, marginBottom: 10 }}>
          Toutes taxes incluses
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          style={[
            s.primaryButton,
            {
              minHeight: 56,
              justifyContent: 'center',
              backgroundColor: colors.primary,
              opacity: !cart.length || submitting ? 0.5 : 1,
            },
          ]}
          onPress={() => void validateSale()}
          disabled={!cart.length || submitting}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={s.primaryButtonText}>
              {trainingMode ? "Ticket formation" : "Encaisser"} · {formatTND(total)} ›
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={s.container}>
      <StatusBar barStyle="dark-content" />
      {trainingMode ? (
        <View style={{ backgroundColor: '#b45309', paddingVertical: 6, paddingHorizontal: 16 }}>
          <Text style={{ color: '#fff', fontWeight: '800', textAlign: 'center' }}>
            MODE FORMATION · tickets sans valeur fiscale · aucune vente enregistrée
          </Text>
        </View>
      ) : null}
      <View
        style={{
          backgroundColor: '#fff',
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 }}>
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                backgroundColor: colors.primary,
                alignItems: 'center',
                justifyContent: 'center',
                marginRight: 10,
              }}
            >
              <Text style={{ color: '#fff', fontSize: 23, fontWeight: '900' }}>▥</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 17 }}
                numberOfLines={1}
              >
                {workspace.company.name}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }} numberOfLines={1}>
                {workspace.branch.name} ·{' '}
                {registerLabel ?? BUSINESS_TYPE_LABELS[workspace.businessType]}
              </Text>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Badge
              label={pendingSales ? `${pendingSales} vente(s) en attente` : 'Synchronisé'}
              kind={pendingSales ? 'warning' : 'success'}
            />
            <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 4 }}>
              {workspace.user.firstName
                ? `Bonjour, ${workspace.user.firstName}`
                : workspace.user.email}{' '}
              · {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <View
            style={{
              flex: 1,
              borderRadius: 12,
              backgroundColor: '#f8fafc',
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>Ventes aujourd’hui</Text>
            <Text
              style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '800', marginTop: 2 }}
            >
              {todaySales.length}
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              borderRadius: 12,
              backgroundColor: '#f8fafc',
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>Total aujourd’hui</Text>
            <Text
              style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '800', marginTop: 2 }}
            >
              {formatTND(todaySales.reduce((sum, sale) => sum + saleNet(sale), 0))}
            </Text>
          </View>
        </View>
      </View>

      <View style={{ flex: 1, flexDirection: isWide ? 'row' : 'column', padding: 12, gap: 12 }}>
        <View style={{ flex: isWide ? 1.85 : 1, minWidth: 0 }}>
          {productsError ? (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => void refreshProducts()}
              style={{
                backgroundColor: '#fef3c7',
                borderRadius: 10,
                padding: 10,
                marginBottom: 8,
              }}
            >
              <Text style={{ color: '#92400e', fontWeight: '700' }}>
                Catalogue local affiché — serveur indisponible. Touchez pour réessayer.
              </Text>
            </TouchableOpacity>
          ) : productsLoading && products.length === 0 ? (
            <Text style={{ color: colors.textSecondary, marginBottom: 8 }}>
              Chargement du catalogue…
            </Text>
          ) : null}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              borderRadius: 14,
              backgroundColor: '#fff',
              borderWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 12,
            }}
          >
            <TextInput
              ref={searchRef}
              accessibilityLabel="Rechercher un produit ou scanner son code-barres"
              style={{ flex: 1, minHeight: 50, color: colors.textPrimary, fontSize: 15 }}
              placeholder="Rechercher un produit…"
              value={search}
              onChangeText={setSearch}
              onSubmitEditing={handleSearchSubmit}
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Activer le champ de saisie du code-barres"
              onPress={() => searchRef.current?.focus()}
              style={{
                minWidth: 44,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.primary, fontSize: 21 }}>▦</Text>
            </TouchableOpacity>
          </View>

          <View style={{ marginTop: 8, marginBottom: 4 }}>
            <FilterChips options={categories} value={category} onChange={setCategory} />
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: isWide ? 12 : 84 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {quickProducts.length && category === 'Tous' && !search ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 5 }}>
                {quickProducts.map(({ key, product }) => {
                  const outOfStock = typeof product.stock === 'number' && product.stock <= 0;
                  return (
                    <TouchableOpacity
                      key={product.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Touche directe ${key.label ?? product.name}`}
                      disabled={outOfStock}
                      onPress={() => addToCart(product)}
                      style={{
                        minHeight: 48,
                        borderRadius: 12,
                        paddingHorizontal: 14,
                        justifyContent: 'center',
                        backgroundColor: '#fff',
                        borderWidth: 2,
                        borderColor: key.color ?? colors.primary,
                        opacity: outOfStock ? 0.5 : 1,
                      }}
                    >
                      <Text style={{ color: colors.textPrimary, fontWeight: '800' }}>
                        {key.label ?? product.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
            {filteredProducts.length === 0 ? (
              <EmptyState text="Aucun produit trouvé. Essayez un autre nom ou code-barres." />
            ) : (
              productRows.map((row, rowIndex) => (
                <View key={`row-${rowIndex}`} style={{ flexDirection: 'row' }}>
                  {row.map((product) => {
                    const outOfStock = typeof product.stock === 'number' && product.stock <= 0;
                    const lowStock = isLowStock(product.stock, product.lowStockThreshold);
                    const promotion = activePromotion(product, clock);
                    const imageUri = getProductImageUrl(product.imageUrl);
                    return (
                      <View
                        key={product.id}
                        style={{ width: `${100 / catalogColumns}%`, padding: 5 }}
                      >
                        <TouchableOpacity
                          accessibilityRole="button"
                          accessibilityLabel={`Ajouter ${product.name}, ${formatTND(sellingPrice(product, clock))}${outOfStock ? ', épuisé' : ''}`}
                          disabled={outOfStock}
                          onPress={() => addToCart(product)}
                          style={{
                            minHeight: 148,
                            borderRadius: 14,
                            padding: 12,
                            backgroundColor: '#fff',
                            borderWidth: 1,
                            borderColor: colors.border,
                            opacity: outOfStock ? 0.58 : 1,
                          }}
                        >
                          {imageUri ? (
                            <Image
                              source={{ uri: imageUri }}
                              accessibilityLabel={`Photo de ${product.name}`}
                              style={{
                                width: '100%',
                                height: 76,
                                borderRadius: 10,
                                backgroundColor: colors.border,
                                marginBottom: 8,
                              }}
                              resizeMode="cover"
                            />
                          ) : (
                            <View
                              style={{
                                width: 42,
                                height: 42,
                                borderRadius: 12,
                                backgroundColor: colors.chipBg,
                                alignItems: 'center',
                                justifyContent: 'center',
                                marginBottom: 8,
                              }}
                            >
                              <Text
                                style={{ color: colors.primary, fontSize: 19, fontWeight: '800' }}
                              >
                                {(product.category ?? product.name).slice(0, 1).toUpperCase()}
                              </Text>
                            </View>
                          )}
                          <Text
                            numberOfLines={2}
                            style={{
                              minHeight: 38,
                              color: colors.textPrimary,
                              fontWeight: '700',
                              fontSize: 14,
                            }}
                          >
                            {product.name}
                          </Text>
                          <Text
                            style={{
                              color: colors.primaryDark,
                              fontWeight: '900',
                              fontSize: 15,
                              marginTop: 4,
                            }}
                          >
                            {formatTND(sellingPrice(product, clock))}
                          </Text>
                          {promotion ? (
                            <Text style={{ color: colors.danger, fontSize: 12 }} numberOfLines={1}>
                              <Text style={{ textDecorationLine: 'line-through' }}>
                                {formatTND(product.price)}
                              </Text>{' '}
                              {promotion.name}
                            </Text>
                          ) : null}
                          <View style={{ marginTop: 7 }}>
                            {outOfStock ? (
                              <Badge label="Épuisé" kind="danger" />
                            ) : typeof product.stock !== 'number' ? (
                              <Badge label="Stock non suivi" />
                            ) : lowStock ? (
                              <Badge label={`Stock faible (${formatQty(product.stock, product.unit)})`} kind="warning" />
                            ) : (
                              <Badge label={`En stock (${formatQty(product.stock, product.unit)})`} kind="success" />
                            )}
                          </View>
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                  {row.length < catalogColumns
                    ? Array.from({ length: catalogColumns - row.length }, (_, index) => (
                        <View
                          key={`empty-${rowIndex}-${index}`}
                          style={{ width: `${100 / catalogColumns}%` }}
                        />
                      ))
                    : null}
                </View>
              ))
            )}
          </ScrollView>
        </View>

        {isWide ? (
          <View style={{ flex: 1, minWidth: 330, maxWidth: 440 }}>{renderCartPanel()}</View>
        ) : null}
      </View>

      {!isWide ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`Ouvrir le panier, ${cartCount} article(s), total ${formatTND(total)}`}
          onPress={() => setCartOpen(true)}
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: 12,
            minHeight: 58,
            borderRadius: 16,
            paddingHorizontal: 18,
            backgroundColor: colors.primary,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            shadowColor: '#000',
            shadowOpacity: 0.18,
            shadowRadius: 10,
            elevation: 5,
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>
            🛒 Panier · {cartCount}
          </Text>
          <Text style={{ color: '#fff', fontWeight: '900', fontSize: 17 }}>
            {formatTND(total)} ›
          </Text>
        </TouchableOpacity>
      ) : null}

      <Modal
        visible={cartOpen && !isWide}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setCartOpen(false)}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <StatusBar barStyle="dark-content" />
          {renderCartPanel(true)}
        </SafeAreaView>
      </Modal>

      <ClientPickerModal
        visible={pickerOpen}
        clients={clients}
        onClose={() => setPickerOpen(false)}
        onSelect={(selectedClient) => {
          chooseClient(selectedClient);
          setPickerOpen(false);
        }}
      />
      <Modal
        visible={weighing !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setWeighing(null)}
      >
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            padding: 20,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
          }}
        >
          <View style={[s.card, { width: '100%', maxWidth: 380 }]}>
            <Text style={s.sectionTitle}>{weighing?.name}</Text>
            <Text style={{ color: colors.textSecondary, marginBottom: 10 }}>
              {formatTND(weighing ? sellingPrice(weighing, clock) : 0)} / {UNIT_SYMBOLS[weighing?.unit ?? 'piece']}
              {typeof weighing?.stock === 'number'
                ? ` · ${formatQty(weighing.stock, weighing.unit)} en stock`
                : ''}
            </Text>
            <TextInput
              style={[s.input, { fontSize: 24, fontWeight: '700' }]}
              placeholder={`Quantité en ${UNIT_SYMBOLS[weighing?.unit ?? 'piece']} (ex. 0,350)`}
              accessibilityLabel="Quantité pesée ou mesurée"
              value={weightInput}
              onChangeText={setWeightInput}
              onSubmitEditing={confirmWeight}
              keyboardType="decimal-pad"
              autoFocus
            />
            <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: '800' }}>
              {formatTND(weight > 0 ? lineTotal(weighing ? sellingPrice(weighing, clock) : 0, round3(weight)) : 0)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setWeighing(null)}
                style={{
                  flex: 1,
                  minHeight: 48,
                  borderRadius: 10,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.border,
                }}
              >
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={confirmWeight}
                style={{
                  flex: 1,
                  minHeight: 48,
                  borderRadius: 10,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.primary,
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '800' }}>Valider</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <ReceiptModal
        sale={lastSale}
        companyName={workspace.company.name}
        onClose={() => setLastSale(null)}
      />
    </SafeAreaView>
  );
}
