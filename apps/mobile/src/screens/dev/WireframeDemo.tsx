import { Text, View } from 'react-native';

import { colors } from '../../theme/styles';
import MobileWireframeDemo from '../../../../../docs/wireframes/mobile-wireframes';

// Écran de prévisualisation des wireframes — outil de développement uniquement.
// Ne pas l'enregistrer dans la navigation de production.
export default function WireframeDemoScreen() {
  if (!__DEV__) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text style={{ color: colors.textSecondary }}>Écran indisponible en production.</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <MobileWireframeDemo />
    </View>
  );
}