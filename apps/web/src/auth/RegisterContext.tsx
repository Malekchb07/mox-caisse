import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  type CashRegisterInfo,
  getCashRegisters,
  registerStorageKey,
  setActiveRegisterId,
} from '../lib/api';
import { useAuth, useWorkspace } from './AuthContext';

type RegisterContextValue = {
  /** Caisses de l'établissement (actives et, pour les responsables, désactivées). */
  registers: CashRegisterInfo[];
  activeRegisters: CashRegisterInfo[];
  /** Caisse de ce poste (null tant qu'aucune n'est choisie avec plusieurs caisses). */
  current: CashRegisterInfo | null;
  choose: (id: string) => void;
  reload: () => Promise<void>;
};

const RegisterContext = createContext<RegisterContextValue | null>(null);

/**
 * Rattache ce poste à une caisse de l'établissement. Le choix est mémorisé sur
 * le poste (stockage local) et envoyé avec chaque opération : vente,
 * remboursement, tiroir, clôture Z.
 */
export function RegisterProvider({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const branchId = workspace.branch.id;
  const [registers, setRegisters] = useState<CashRegisterInfo[]>([]);
  const [chosen, setChosen] = useState<string | null>(() =>
    typeof localStorage === 'undefined' ? null : localStorage.getItem(registerStorageKey(branchId)),
  );

  const reload = useCallback(async () => {
    try {
      setRegisters(await getCashRegisters(token));
    } catch {
      // Hors ligne ou rôle sans accès : on garde la dernière liste connue.
    }
  }, [token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const activeRegisters = useMemo(() => registers.filter((register) => register.isActive), [registers]);
  const current = useMemo(() => {
    const picked = activeRegisters.find((register) => register.id === chosen);
    if (picked) return picked;
    return activeRegisters.length === 1 ? activeRegisters[0] : null;
  }, [activeRegisters, chosen]);

  // Synchronisé pendant le rendu : les requêtes lancées par les pages enfants
  // partent déjà avec la bonne caisse.
  setActiveRegisterId(current?.id ?? (registers.length === 0 ? chosen : null));

  const choose = useCallback(
    (id: string) => {
      localStorage.setItem(registerStorageKey(branchId), id);
      setChosen(id);
    },
    [branchId],
  );

  const value = useMemo(
    () => ({ registers, activeRegisters, current, choose, reload }),
    [registers, activeRegisters, current, choose, reload],
  );
  return <RegisterContext.Provider value={value}>{children}</RegisterContext.Provider>;
}

export function useRegisters() {
  const ctx = useContext(RegisterContext);
  if (!ctx) throw new Error('useRegisters must be used within a RegisterProvider');
  return ctx;
}
