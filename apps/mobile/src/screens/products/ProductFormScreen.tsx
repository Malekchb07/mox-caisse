import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { STOCK_MOVEMENT_LABELS } from '@caisse/types';
import { Chip } from '../../components/ui';
import { useData } from '../../context/DataContext';
import { useWorkspace } from '../../context/AuthContext';
import type { ProductsStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import type { Product, ProductUnit } from '../../types';
import { getProductImageUrl } from '../../../lib/api';
import { isMeasured, parseDecimal, round3 } from '../../utils/format';

type Nav = NativeStackNavigationProp<ProductsStackParamList, 'ProductForm'>;
type Rte = RouteProp<ProductsStackParamList, 'ProductForm'>;

const UNIT_CHOICES: Array<{ value: ProductUnit; label: string }> = [
  { value: 'piece', label: 'À la pièce' },
  { value: 'kg', label: 'Au kilo' },
  { value: 'litre', label: 'Au litre' },
  { value: 'metre', label: 'Au mètre' },
];

export default function ProductFormScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Rte>();
  const editingProduct = route.params?.product;
  const workspace = useWorkspace();
  const canAdjustStock = workspace.user.roles.some(
    (role) => role === 'manager' || role === 'owner',
  );
  const {
    products,
    addProduct,
    updateProduct,
    adjustStock,
    getStockMovements,
    uploadProductImage,
    deleteProductImage,
  } = useData();

  const [name, setName] = useState(editingProduct?.name ?? '');
  const [price, setPrice] = useState(editingProduct ? String(editingProduct.price) : '');
  const [barcode, setBarcode] = useState(editingProduct?.barcode ?? '');
  const [category, setCategory] = useState(editingProduct?.category ?? '');
  const [stock, setStock] = useState(
    typeof editingProduct?.stock === 'number' ? String(editingProduct.stock) : '',
  );
  const [lowStockThreshold, setLowStockThreshold] = useState(
    String(editingProduct?.lowStockThreshold ?? 5),
  );
  const [taxRate, setTaxRate] = useState<number>(editingProduct?.taxRate ?? 19);
  const [unit, setUnit] = useState<ProductUnit>(editingProduct?.unit ?? 'piece');
  const [stockEntry, setStockEntry] = useState('');
  const [stockNote, setStockNote] = useState('');
  const [stockMovements, setStockMovements] = useState<
    Awaited<ReturnType<typeof getStockMovements>>
  >([]);
  const [stockHistoryError, setStockHistoryError] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [savedProduct, setSavedProduct] = useState<Product | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const priceRef = useRef<TextInput>(null);
  const barcodeRef = useRef<TextInput>(null);
  const categoryRef = useRef<TextInput>(null);
  const stockRef = useRef<TextInput>(null);

  useEffect(() => {
    if (!editingProduct) return;
    let active = true;
    void getStockMovements(editingProduct.id)
      .then((movements) => {
        if (active) setStockMovements(movements);
      })
      .catch((error: unknown) => {
        if (active) {
          setStockHistoryError(
            error instanceof Error ? error.message : 'Impossible de charger l’historique de stock.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [editingProduct, getStockMovements]);

  const existingCategories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter((c): c is string => !!c))),
    [products],
  );

  const generateBarcode = () => {
    let code = '';
    do {
      code = String(Date.now()).slice(-8) + String(Math.floor(Math.random() * 10));
    } while (products.some((p) => p.barcode === code));
    setBarcode(code);
  };

  const handleChooseImage = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Accès aux photos refusé',
          'Autorisez l’accès à votre galerie pour choisir une photo de produit.',
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!result.canceled) {
        setSelectedImage(result.assets[0]);
        setRemovePhoto(false);
      }
    } catch (error) {
      Alert.alert(
        'Galerie indisponible',
        error instanceof Error ? error.message : 'Impossible d’ouvrir la galerie.',
      );
    }
  };

  const handleSave = async () => {
    if (isSaving) return;
    const parsedPrice = parseDecimal(price);
    const cleanBarcode = barcode.trim();
    const productToUpdate = savedProduct ?? editingProduct;

    if (!name.trim()) {
      Alert.alert('Nom requis', 'Merci de renseigner le nom du produit.');
      return;
    }
    if (Number.isNaN(parsedPrice) || parsedPrice <= 0) {
      Alert.alert('Prix invalide', 'Le prix doit être supérieur à 0.');
      return;
    }
    if (!cleanBarcode) {
      Alert.alert('Code-barres requis', 'Saisissez ou scannez un code, ou utilisez "Générer".');
      return;
    }
    if (products.some((p) => p.id !== productToUpdate?.id && p.barcode === cleanBarcode)) {
      Alert.alert('Code déjà utilisé', 'Un autre produit utilise déjà ce code-barres.');
      return;
    }

    const parseQuantity = (value: string) => Number(value.trim().replace(',', '.'));
    const isValidQuantity = (value: number) =>
      isMeasured(unit)
        ? Number.isFinite(value) && round3(value) === value
        : Number.isInteger(value);
    const quantityHint = isMeasured(unit)
      ? 'Saisissez une quantité positive, avec 3 décimales au plus.'
      : 'Un article vendu à la pièce a une quantité entière et positive.';
    let parsedStock: number | undefined;
    if (stock.trim()) {
      parsedStock = parseQuantity(stock);
      if (!isValidQuantity(parsedStock) || parsedStock < 0) {
        Alert.alert('Stock invalide', quantityHint);
        return;
      }
    }
    const parsedThreshold = parseQuantity(lowStockThreshold);
    if (!isValidQuantity(parsedThreshold) || parsedThreshold < 0) {
      Alert.alert('Seuil invalide', quantityHint);
      return;
    }

    const hasStockCorrection =
      !!productToUpdate && (parsedStock ?? null) !== (productToUpdate.stock ?? null);
    const parsedEntry = stockEntry.trim() ? parseQuantity(stockEntry) : 0;
    if (stockEntry.trim() && (!isValidQuantity(parsedEntry) || parsedEntry <= 0)) {
      Alert.alert('Entrée invalide', quantityHint);
      return;
    }
    if (hasStockCorrection && typeof parsedStock !== 'number') {
      Alert.alert(
        'Stock invalide',
        'Le suivi du stock ne peut pas être désactivé ici. Saisissez une quantité.',
      );
      return;
    }
    if (hasStockCorrection && parsedEntry > 0) {
      Alert.alert(
        'Ajustement ambigu',
        'Choisissez soit une correction du stock actuel, soit une entrée de stock.',
      );
      return;
    }
    if (hasStockCorrection && !stockNote.trim()) {
      Alert.alert('Justification requise', 'Indiquez le motif de la correction de stock.');
      return;
    }

    const common = {
      name: name.trim(),
      // Le dinar compte 3 décimales (millimes) : ne jamais arrondir au centime.
      price: Math.round(parsedPrice * 1000) / 1000,
      barcode: cleanBarcode,
      category: category.trim() || undefined,
      lowStockThreshold: parsedThreshold,
      taxRate,
      unit,
    };

    setIsSaving(true);
    try {
      let saved = productToUpdate
        ? await updateProduct({ ...productToUpdate, ...common })
        : await addProduct({ ...common, stock: parsedStock });
      setSavedProduct(saved);

      if (hasStockCorrection && typeof parsedStock === 'number') {
        saved = await adjustStock(saved.id, {
          quantity: parsedStock,
          reason: 'correction',
          expectedStock: productToUpdate?.stock ?? null,
          note: stockNote.trim(),
        });
        setSavedProduct(saved);
      } else if (productToUpdate && parsedEntry > 0) {
        saved = await adjustStock(saved.id, {
          quantity: parsedEntry,
          reason: 'entry',
          expectedStock: productToUpdate.stock ?? null,
          note: stockNote.trim() || undefined,
        });
        setSavedProduct(saved);
        setStockEntry('');
      }

      if (selectedImage) {
        await uploadProductImage(saved.id, {
          uri: selectedImage.uri,
          fileName: selectedImage.fileName,
          mimeType: selectedImage.mimeType,
        });
      } else if (removePhoto && saved.imageUrl) {
        await deleteProductImage(saved.id);
      }

      navigation.goBack();
    } catch (error) {
      Alert.alert(
        'Enregistrement impossible',
        error instanceof Error
          ? error.message
          : 'Une erreur est survenue pendant l’enregistrement.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const currentImageUri =
    selectedImage?.uri ?? (removePhoto ? undefined : getProductImageUrl(editingProduct?.imageUrl));

  return (
    <SafeAreaView edges={['left', 'right']} style={s.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <Text style={s.sectionTitle}>
            {editingProduct ? 'Modifier le produit' : 'Nouveau produit'}
          </Text>

          <View
            style={[s.card, { alignItems: 'center', marginBottom: 8, backgroundColor: '#f8fafc' }]}
          >
            {currentImageUri ? (
              <Image
                source={{ uri: currentImageUri }}
                accessibilityLabel={`Photo de ${name || 'produit'}`}
                style={{
                  width: 168,
                  height: 168,
                  borderRadius: 14,
                  backgroundColor: colors.border,
                }}
                resizeMode="cover"
              />
            ) : (
              <View
                style={{
                  width: 168,
                  height: 168,
                  borderRadius: 14,
                  backgroundColor: colors.chipBg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: colors.primary, fontSize: 48, fontWeight: '800' }}>
                  {(name.trim() || 'P').slice(0, 1).toUpperCase()}
                </Text>
                <Text style={{ color: colors.textSecondary, marginTop: 4 }}>Aucune photo</Text>
              </View>
            )}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <TouchableOpacity
                accessibilityRole="button"
                style={[
                  s.secondaryButton,
                  { paddingHorizontal: 16, minHeight: 44, justifyContent: 'center' },
                ]}
                onPress={() => void handleChooseImage()}
              >
                <Text style={s.secondaryButtonText}>
                  {currentImageUri ? 'Changer la photo' : 'Choisir une photo'}
                </Text>
              </TouchableOpacity>
              {currentImageUri ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  style={{
                    backgroundColor: colors.dangerBg,
                    borderRadius: 14,
                    paddingHorizontal: 14,
                    minHeight: 44,
                    justifyContent: 'center',
                  }}
                  onPress={() => {
                    setSelectedImage(null);
                    setRemovePhoto(true);
                  }}
                >
                  <Text style={{ color: colors.danger, fontWeight: '700' }}>Supprimer</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 12,
                marginTop: 8,
                textAlign: 'center',
              }}
            >
              JPEG, PNG ou WebP · 5 Mo maximum · partagé avec les autres appareils
            </Text>
          </View>

          <TextInput
            style={s.input}
            placeholder="Nom du produit"
            value={name}
            onChangeText={setName}
            returnKeyType="next"
            onSubmitEditing={() => priceRef.current?.focus()}
          />
          <TextInput
            ref={priceRef}
            style={s.input}
            placeholder="Prix (TND)"
            value={price}
            onChangeText={setPrice}
            keyboardType="decimal-pad"
          />

          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              ref={barcodeRef}
              style={[s.input, { flex: 1 }]}
              placeholder="Code-barres"
              value={barcode}
              onChangeText={setBarcode}
              autoCapitalize="none"
              returnKeyType="next"
              onSubmitEditing={() => categoryRef.current?.focus()}
            />
            <TouchableOpacity
              onPress={generateBarcode}
              style={{
                backgroundColor: colors.chipBg,
                borderRadius: 10,
                paddingVertical: 12,
                paddingHorizontal: 12,
              }}
            >
              <Text style={{ color: colors.chipText, fontWeight: '700' }}>Générer</Text>
            </TouchableOpacity>
          </View>

          <TextInput
            ref={categoryRef}
            style={s.input}
            placeholder="Catégorie (optionnel)"
            value={category}
            onChangeText={setCategory}
            returnKeyType="next"
            onSubmitEditing={() => stockRef.current?.focus()}
          />
          {existingCategories.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              {existingCategories.map((c) => (
                <Chip key={c} label={c} active={category === c} onPress={() => setCategory(c)} />
              ))}
            </View>
          ) : null}

          <TextInput
            ref={stockRef}
            style={[s.input, editingProduct && !canAdjustStock ? { opacity: 0.6 } : null]}
            placeholder="Stock actuel (vide = non suivi)"
            value={stock}
            onChangeText={setStock}
            keyboardType="decimal-pad"
            editable={!editingProduct || canAdjustStock}
          />
          <Text style={[s.subtitle, { marginBottom: 6 }]}>Vendu</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {UNIT_CHOICES.map((choice) => (
              <Chip
                key={choice.value}
                label={choice.label}
                active={unit === choice.value}
                onPress={() => setUnit(choice.value)}
              />
            ))}
          </View>
          <Text style={[s.subtitle, { marginBottom: 6 }]}>TVA incluse dans le prix</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {[19, 13, 7, 0].map((rate) => (
              <Chip
                key={rate}
                label={rate === 0 ? 'Exonéré' : `${rate} %`}
                active={taxRate === rate}
                onPress={() => setTaxRate(rate)}
              />
            ))}
          </View>
          <TextInput
            style={s.input}
            placeholder="Seuil d’alerte stock (par défaut : 5)"
            value={lowStockThreshold}
            onChangeText={setLowStockThreshold}
            keyboardType="decimal-pad"
          />
          {editingProduct && canAdjustStock ? (
            <TextInput
              style={s.input}
              placeholder="Quantité à ajouter au stock (entrée)"
              value={stockEntry}
              onChangeText={setStockEntry}
              keyboardType="decimal-pad"
            />
          ) : null}
          {editingProduct && canAdjustStock ? (
            <TextInput
              style={s.input}
              placeholder="Motif de correction ou note d’entrée"
              value={stockNote}
              onChangeText={setStockNote}
              maxLength={500}
            />
          ) : null}

          {editingProduct ? (
            <View style={[s.card, { marginTop: 8 }]}>
              <Text style={s.sectionTitle}>Historique des mouvements de stock</Text>
              {stockHistoryError ? (
                <Text style={{ color: colors.danger }}>{stockHistoryError}</Text>
              ) : stockMovements.length === 0 ? (
                <Text style={{ color: colors.textSecondary }}>Aucun mouvement enregistré.</Text>
              ) : (
                stockMovements.map((movement) => (
                  <Text key={movement.id} style={{ color: colors.textSecondary, marginTop: 6 }}>
                    {new Date(movement.createdAt).toLocaleString('fr-FR')} ·{' '}
                    {STOCK_MOVEMENT_LABELS[movement.reason]} ·{' '}
                    {movement.quantityDelta > 0 ? '+' : ''}
                    {movement.quantityDelta}
                    {movement.note ? ` · ${movement.note}` : ''}
                  </Text>
                ))
              )}
            </View>
          ) : null}

          <TouchableOpacity
            style={[s.primaryButton, { marginTop: 16, opacity: isSaving ? 0.6 : 1 }]}
            onPress={() => void handleSave()}
            disabled={isSaving}
          >
            {isSaving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.primaryButtonText}>
                {editingProduct ? 'Enregistrer les modifications' : 'Ajouter le produit'}
              </Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.secondaryButton, { marginTop: 10 }]}
            onPress={() => navigation.goBack()}
          >
            <Text style={s.secondaryButtonText}>Annuler</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
