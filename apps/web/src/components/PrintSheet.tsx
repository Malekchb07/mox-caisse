import { ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/** Bouton qui imprime des pages A4 sans quitter l'écran. */
export function PrintSheet(props: { label: string; children: ReactNode }) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    window.print();
    setPrinting(false);
  }, [printing]);
  return (
    <>
      <button type="button" className="text-button" onClick={() => setPrinting(true)}>{props.label}</button>
      {printing
        ? createPortal(
            <div className="label-print sheet-print">
              <style>{`@media print {
                @page { size: A4; margin: 14mm; }
                #root { display: none !important; }
                .label-print { display: block !important; }
              }`}</style>
              {props.children}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
