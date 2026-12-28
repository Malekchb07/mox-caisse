import type { VoucherView } from '@caisse/types';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { barcodeBars, encodeBarcode } from '../lib/barcode';
import { dayLabel } from '../lib/days';
import { formatTnd } from '../lib/quantity';

/** Bouton qui imprime une carte ou un bon avec son code-barres, au format 80 × 50 mm. */
export function PrintCode(props: { title: string; lines: string[]; code: string }) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    window.print();
    setPrinting(false);
  }, [printing]);
  const barcode = encodeBarcode(props.code);
  return (
    <>
      <button type="button" className="text-button" onClick={() => setPrinting(true)}>Imprimer</button>
      {printing
        ? createPortal(
            <div className="label-print">
              <style>{`@media print {
                @page { size: 80mm 50mm; margin: 0; }
                #root { display: none !important; }
                .label-print { display: block !important; }
              }`}</style>
              <div className="label" style={{ width: '80mm', height: '50mm', fontSize: '4mm' }}>
                <div className="label-price"><strong>{props.title}</strong></div>
                {props.lines.map((line) => <div key={line} className="label-name">{line}</div>)}
                {barcode ? (
                  <svg className="label-barcode" viewBox={`0 0 ${barcode.modules.length + 2 * barcode.quiet} 10`} preserveAspectRatio="none" shapeRendering="crispEdges">
                    {barcodeBars(barcode).map((bar) => <rect key={bar.x} x={bar.x} y={0} width={bar.width} height={10} />)}
                  </svg>
                ) : null}
                <div className="label-code">{props.code}</div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export function PrintVoucher({ voucher, shop }: { voucher: VoucherView; shop: string }) {
  return (
    <PrintCode
      title={`Bon de ${formatTnd(voucher.balance)}`}
      lines={[shop, voucher.expiresDay ? `Valable jusqu’au ${dayLabel(voucher.expiresDay)}` : 'Sans date de fin']}
      code={voucher.code}
    />
  );
}
