import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Chip } from '../../components/ui';
import { useData } from '../../context/DataContext';
import type { ProductsStackParamList } from '../../navigation/types';
import { colors, sharedStyles as s } from '../../theme/styles';
import type { Product } from '../../types';
import { getProductImageUrl } from '../../../lib/api';
import { parseDecimal } from '../../utils/format';

type Nav = NativeStackNavigationProp<ProductsStackParamList, 'ProductForm'>;
type Rte = RouteProp<ProductsStackParamList, 'ProductForm'>;

export default function ProductFormScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Rte>();
  const editingProduct = route.params?.product;
  const { products, addProduct, updateProduct, uploadProductImage, deleteProductImage } = useData();

  const [name, setName] = useState(editingProduct?.name ?? '');
  const [price, setPrice] = useState(editingProduct ? String(editingProduct.price) : '');
  const [barcode, setBarcode] = useState(editingProduct?.barcode ?? '');
  const [category, setCategory] = useState(editingProduct?.category ?? '');
  const [stock, setStock] = useState(
    typeof editingProduct?.stock === 'number' ? String(editingProduct.stock) : '',
  );
  const [selectedImage, setSelectedImage] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [savedProduct, setSavedProduct] = useState<Product | null>(null);
  const [isSaving, setIsSaving] = useState(false);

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

    setIsSaving(true);
    try {
      const saved = productToUpdate
        ? await updateProduct({ ...productToUpdate, ...common })
        : await addProduct(common);
      setSavedProduct(saved);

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
    <SafeAreaView style={s.container}>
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
            style={s.input}
            placeholder="Stock (optionnel — vide = non suivi)"
            value={stock}
            onChangeText={setStock}
            keyboardType="number-pad"
          />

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
