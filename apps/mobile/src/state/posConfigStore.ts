import { DEFAULT_PAYMENT_MODES, type PaymentMode, type PosConfig } from '@caisse/types';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** Réglages de caisse de l'établissement, gardés sur l'appareil pour le hors ligne. */
const DEFAULT_CONFIG: PosConfig = {
  paymentModes: DEFAULT_PAYMENT_MODES.map(
    (mode, position): PaymentMode => ({ ...mode, id: mode.code, isActive: true, position }),
  ),
  quickKeys: [],
  scaleFormats: [],
  loyalty: { isActive: false, subscriptionProductIds: [] },
};

const storageKey = (branchId: string) => `caisse.pos-config.v1.${branchId}`;

type PosConfigState = {
  config: PosConfig;
  /** Reprend les derniers réglages connus de l'établissement. */
  load: (branchId: string) => void;
  save: (branchId: string, config: PosConfig) => void;
};

export const usePosConfigStore = create<PosConfigState>((set) => ({
  config: DEFAULT_CONFIG,
  load: (branchId) => {
    let config = DEFAULT_CONFIG;
    try {
      const raw = Storage.getItemSync(storageKey(branchId));
      if (raw) config = { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as Partial<PosConfig>) };
    } catch {
      // Réglages illisibles : les modes habituels restent disponibles.
    }
    set({ config });
  },
  save: (branchId, config) => {
    set({ config });
    try {
      Storage.setItemSync(storageKey(branchId), JSON.stringify(config));
    } catch {
      // Les réglages restent utilisables pendant la session.
    }
  },
}));
