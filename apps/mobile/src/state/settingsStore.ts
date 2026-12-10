import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** Réglages propres à l'appareil (imprimante, mode formation), conservés localement. */
export type PrinterSelection = { id: string; name: string };
export type PaperWidth = 32 | 48;

type SettingsState = {
  printer: PrinterSelection | null;
  paperWidth: PaperWidth;
  autoPrint: boolean;
  trainingMode: boolean;
  setPrinter: (printer: PrinterSelection | null) => void;
  setPaperWidth: (width: PaperWidth) => void;
  setAutoPrint: (enabled: boolean) => void;
  setTrainingMode: (enabled: boolean) => void;
};

const STORAGE_KEY = 'caisse.device-settings.v1';

type Persisted = Pick<SettingsState, 'printer' | 'paperWidth' | 'autoPrint'>;

function loadPersisted(): Persisted {
  try {
    const raw = Storage.getItemSync(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Persisted>;
      return {
        printer:
          parsed.printer && typeof parsed.printer.id === 'string'
            ? { id: parsed.printer.id, name: String(parsed.printer.name ?? 'Imprimante') }
            : null,
        paperWidth: parsed.paperWidth === 48 ? 48 : 32,
        autoPrint: parsed.autoPrint === true,
      };
    }
  } catch {
    // Réglages illisibles : on repart des valeurs par défaut.
  }
  return { printer: null, paperWidth: 32, autoPrint: false };
}

function persist(state: Persisted): void {
  try {
    Storage.setItemSync(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // L'échec de sauvegarde n'empêche pas d'utiliser l'imprimante pendant la session.
  }
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...loadPersisted(),
  // Le mode formation n'est jamais restauré au redémarrage : il doit être activé
  // explicitement pour éviter d'encaisser de vraies ventes « sans valeur fiscale ».
  trainingMode: false,
  setPrinter: (printer) => {
    set({ printer });
    persist({ printer, paperWidth: get().paperWidth, autoPrint: get().autoPrint });
  },
  setPaperWidth: (paperWidth) => {
    set({ paperWidth });
    persist({ printer: get().printer, paperWidth, autoPrint: get().autoPrint });
  },
  setAutoPrint: (autoPrint) => {
    set({ autoPrint });
    persist({ printer: get().printer, paperWidth: get().paperWidth, autoPrint });
  },
  setTrainingMode: (trainingMode) => set({ trainingMode }),
}));
