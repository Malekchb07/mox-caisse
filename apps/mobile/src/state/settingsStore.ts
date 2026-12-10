import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** Réglages propres à l'appareil (imprimante, mode formation), conservés localement. */
export type PrinterSelection = { id: string; name: string };
/** Caisse de l'établissement à laquelle ce téléphone est rattaché. */
export type RegisterSelection = { id: string; name: string; code: string; branchId: string };
export type PaperWidth = 32 | 48;

type SettingsState = {
  printer: PrinterSelection | null;
  paperWidth: PaperWidth;
  autoPrint: boolean;
  trainingMode: boolean;
  register: RegisterSelection | null;
  setRegister: (register: RegisterSelection | null) => void;
  setPrinter: (printer: PrinterSelection | null) => void;
  setPaperWidth: (width: PaperWidth) => void;
  setAutoPrint: (enabled: boolean) => void;
  setTrainingMode: (enabled: boolean) => void;
};

const STORAGE_KEY = 'caisse.device-settings.v1';

type Persisted = Pick<SettingsState, 'printer' | 'paperWidth' | 'autoPrint' | 'register'>;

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
        register:
          parsed.register && typeof parsed.register.id === 'string' && typeof parsed.register.branchId === 'string'
            ? {
                id: parsed.register.id,
                name: String(parsed.register.name ?? 'Caisse'),
                code: String(parsed.register.code ?? ''),
                branchId: parsed.register.branchId,
              }
            : null,
      };
    }
  } catch {
    // Réglages illisibles : on repart des valeurs par défaut.
  }
  return { printer: null, paperWidth: 32, autoPrint: false, register: null };
}

function persist(state: Persisted): void {
  try {
    Storage.setItemSync(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // L'échec de sauvegarde n'empêche pas d'utiliser l'imprimante pendant la session.
  }
}

function snapshot(state: SettingsState): Persisted {
  return {
    printer: state.printer,
    paperWidth: state.paperWidth,
    autoPrint: state.autoPrint,
    register: state.register,
  };
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...loadPersisted(),
  // Le mode formation n'est jamais restauré au redémarrage : il doit être activé
  // explicitement pour éviter d'encaisser de vraies ventes « sans valeur fiscale ».
  trainingMode: false,
  setPrinter: (printer) => {
    set({ printer });
    persist({ ...snapshot(get()), printer });
  },
  setPaperWidth: (paperWidth) => {
    set({ paperWidth });
    persist({ ...snapshot(get()), paperWidth });
  },
  setAutoPrint: (autoPrint) => {
    set({ autoPrint });
    persist({ ...snapshot(get()), autoPrint });
  },
  setRegister: (register) => {
    set({ register });
    persist({ ...snapshot(get()), register });
  },
  setTrainingMode: (trainingMode) => set({ trainingMode }),
}));
