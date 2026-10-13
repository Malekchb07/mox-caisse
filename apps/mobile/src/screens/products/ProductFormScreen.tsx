import { useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Chip } from '../../components/ui';
import { useData } from '../../context/DataContext';
import type { ProductsStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import { parseDecimal } from '../../utils/format';

type Nav = NativeStackNavigationProp<ProductsStackParamList, 'ProductForm'>;
type Rte = RouteProp<ProductsStackParamList, 'ProductForm'>;

export default function ProductFormScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Rte>();
  const editingProduct = route.params?.product;
  const { products, addProduct, updateProduct } = useData();

  const [name, setName] = useState(editingProduct?.name ?? '');
  const [price, setPrice] = useState(editingProduct ? String(editingProduct.price) : '');
  const [barcode, setBarcode] = useState(editingProduct?.barcode ?? '');
  const [category, setCategory] = useState(editingProduct?.category ?? '');
  const [stock, setStock] = useState(editingProduct?.stock !== undefined ? String(editingProduct.stock) : '');

  const priceRef = useRef<TextInput>(null);
  const barcodeRef = useRef<TextInput>(null);
  const categoryRef = useRef<TextInput>(null);
  const stockRef = useRef<TextInput>(null);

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

  const handleSave = () => {
    const parsedPrice = parseDecimal(price);
    const cleanBarcode = barcode.trim();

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
    if (products.some((p) => p.id !== editingProduct?.id && p.barcode === cleanBarcode)) {
      Alert.alert('Code déjà utilisé', 'Un autre produit utilise déjà ce code-barres.');
      return;
    }

    let parsedStock: number | undefined;
    if (stock.trim()) {
      parsedStock = parseInt(stock, 10);
      if (Number.isNaN(parsedStock) || parsedStock < 0) {
        Alert.alert('Stock invalide', 'Le stock doit être un entier positif ou nul.');
        return;
      }
    }

    const common = {
      name: name.trim(),
      price: Math.round(parsedPrice * 100) / 100,
      barcode: cleanBarcode,
      category: category.trim() || undefined,
      stock: parsedStock,
    };

    if (editingProduct) {
      updateProduct({ ...editingProduct, ...common });
    } else {
      addProduct(common);
    }
    navigation.goBack();
  };

  return (
    <SafeAreaView style={s.container}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <Text style={s.sectionTitle}>{editingProduct ? 'Modifier le produit' : 'Nouveau produit'}</Text>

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
              style={{ backgroundColor: colors.chipBg, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 12 }}>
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
            style={s.input}
            placeholder="Stock (optionnel — vide = non suivi)"
            value={stock}
            onChangeText={setStock}
            keyboardType="number-pad"
          />

          <TouchableOpacity style={[s.primaryButton, { marginTop: 16 }]} onPress={handleSave}>
            <Text style={s.primaryButtonText}>{editingProduct ? 'Enregistrer les modifications' : 'Ajouter le produit'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.secondaryButton, { marginTop: 10 }]} onPress={() => navigation.goBack()}>
            <Text style={s.secondaryButtonText}>Annuler</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}