import { useEffect } from 'react';
import { create } from 'zustand';

import { getNewOrderCount } from '../../lib/api';

/** Partagé avec l'écran « Commandes », qui connaît le nombre dès qu'il change. */
export const useNewOrderCount = create<{ count: number }>(() => ({ count: 0 }));

/** Commandes à accepter, relues chaque minute ; hors ligne, la dernière valeur reste. */
export function useNewOrders(token: string | null, enabled: boolean): number {
  useEffect(() => {
    if (!enabled || !token) return undefined;
    let current = true;
    const load = () =>
      getNewOrderCount(token).then(
        (count) => {
          if (current) useNewOrderCount.setState({ count });
        },
        () => undefined,
      );
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => {
      current = false;
      clearInterval(timer);
      // Un autre établissement peut ouvrir la session suivante.
      useNewOrderCount.setState({ count: 0 });
    };
  }, [enabled, token]);
  return useNewOrderCount((state) => state.count);
}
