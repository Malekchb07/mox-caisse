import { activePromotion } from '@caisse/types';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import type { Product } from '../lib/api';
import { barcodeBars, encodeBarcode } from '../lib/barcode';

type LabelFormat = {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Planche A4 : étiquettes par rangée et par page, marges et espacement en millimètres. */
  sheet?: { columns: number; perPage: number; top: number; left: number; gap: number };
};

const FORMATS: LabelFormat[] = [
  { id: 'a4-24', name: 'Planche A4, 24 étiquettes (70 × 37 mm)', width: 70, height: 37, sheet: { columns: 3, perPage: 24, top: 0.5, left: 0, gap: 0 } },
  { id: 'a4-40', name: 'Planche A4, 40 étiquettes (52,5 × 29,7 mm)', width: 52.5, height: 29.7, sheet: { columns: 4, perPage: 40, top: 0, left: 0, gap: 0 } },
  { id: 'a4-65', name: 'Planche A4, 65 étiquettes (38,1 × 21,2 mm)', width: 38.1, height: 21.2, sheet: { columns: 5, perPage: 65, top: 10.7, left: 4.65, gap: 2.55 } },
  { id: 'roll-50', name: 'Rouleau 50 × 30 mm', width: 50, height: 30 },
  { id: 'roll-40', name: 'Rouleau 40 × 25 mm', width: 40, height: 25 },
  { id: 'roll-80', name: 'Rouleau gondole 80 × 40 mm', width: 80, height: 40 },
];

const PRICE_UNITS = { piece: '', kg: ' / kg', litre: ' / L', metre: ' / m' } as const;
const price = (value: number) => `${value.toFixed(3).replace('.', ',')} DT`;

function Label({ product, format, promotions }: { product: Product; format: LabelFormat; promotions: boolean }) {
  const promotion = promotions ? activePromotion(product) : null;
  const barcode = encodeBarcode(product.barcode);
  return (
    <div className="label" style={{ width: `${format.width}mm`, height: `${format.height}mm`, fontSize: `${format.height * 0.09}mm` }}>
      <div className="label-name">{product.name}</div>
      <div className="label-price">
        {promotion ? <s>{price(product.price)}</s> : null}
        <strong>{price(promotion?.price ?? product.price)}</strong>
        <small>{PRICE_UNITS[product.unit]}</small>
      </div>
      {barcode ? (
        <svg
          className="label-barcode"
          viewBox={`0 0 ${barcode.modules.length + 2 * barcode.quiet} 10`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`Code-barres ${product.barcode}`}
        >
          {barcodeBars(barcode).map((bar) => (
            <rect key={bar.x} x={bar.x} y={0} width={bar.width} height={10} />
          ))}
        </svg>
      ) : null}
      <div className="label-code">{product.barcode}</div>
    </div>
  );
}

export function LabelsPanel({ products }: { products: Product[] }) {
  const [formatId, setFormatId] = useState(FORMATS[0]!.id);
  const [search, setSearch] = useState('');
  const [copies, setCopies] = useState<Record<number, number>>({});
  const [skip, setSkip] = useState(0);
  const [promotions, setPromotions] = useState(false);

  const format = FORMATS.find((item) => item.id === formatId)!;
  const needle = search.trim().toLocaleLowerCase('fr');
  const shown = products.filter((product) =>
    `${product.name} ${product.barcode} ${product.category ?? ''}`.toLocaleLowerCase('fr').includes(needle),
  );
  const labels = useMemo(
    () => products.flatMap((product) => Array.from({ length: copies[product.id] ?? 0 }, () => product)),
    [copies, products],
  );
  const setCount = (ids: number[], count: number) =>
    setCopies((current) => ({
      ...current,
      ...Object.fromEntries(ids.map((id) => [id, Math.min(500, Math.max(0, Math.trunc(count) || 0))])),
    }));

  const cells: Array<Product | null> = [
    ...Array.from({ length: format.sheet ? Math.min(skip, format.sheet.perPage - 1) : 0 }, () => null),
    ...labels,
  ];
  const perPage = format.sheet?.perPage ?? 1;
  const pages = Array.from({ length: Math.ceil(cells.length / perPage) }, (_, index) =>
    cells.slice(index * perPage, (index + 1) * perPage),
  );

  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Étiquettes de gondole et codes-barres</h2>
          <p className="muted">
            Dans la fenêtre d’impression, choisissez l’échelle 100 % et aucune marge.
          </p>
        </div>
        <button
          type="button"
          className="primary-button"
          disabled={labels.length === 0}
          onClick={() => window.print()}
        >
          Imprimer {labels.length} étiquette(s)
        </button>
      </div>
      <div className="form-grid stock-line">
        <label>
          Format
          <select value={formatId} onChange={(event) => setFormatId(event.target.value)}>
            {FORMATS.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        {format.sheet ? (
          <label>
            Étiquettes déjà utilisées sur la planche
            <input
              type="number"
              min={0}
              max={format.sheet.perPage - 1}
              value={skip}
              onChange={(event) => setSkip(Math.max(0, Math.trunc(Number(event.target.value)) || 0))}
            />
          </label>
        ) : null}
        <label>
          Prix imprimé
          <select value={promotions ? 'promo' : 'normal'} onChange={(event) => setPromotions(event.target.value === 'promo')}>
            <option value="normal">Prix normal</option>
            <option value="promo">Prix en promotion s’il y en a une</option>
          </select>
        </label>
        <label>
          Rechercher
          <input value={search} placeholder="Nom, code ou famille" onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>
      <div className="report-actions">
        <button type="button" className="text-button" onClick={() => setCount(shown.map((product) => product.id), 1)}>
          Une étiquette par article affiché ({shown.length})
        </button>
        <button type="button" className="text-button" onClick={() => setCopies({})}>Tout remettre à zéro</button>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr><th>Article</th><th>Code-barres</th><th className="number">Prix TTC</th><th>Étiquettes</th></tr>
          </thead>
          <tbody>
            {shown.slice(0, 200).map((product) => (
              <tr key={product.id}>
                <td>{product.name}</td>
                <td className="cell-muted">
                  {product.barcode}
                  {encodeBarcode(product.barcode) ? '' : ' (non imprimable en barres)'}
                </td>
                <td className="number">{price(product.price)}{PRICE_UNITS[product.unit]}</td>
                <td>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    className="copies-input"
                    aria-label={`Nombre d’étiquettes de ${product.name}`}
                    value={copies[product.id] || ''}
                    placeholder="0"
                    onChange={(event) => setCount([product.id], Number(event.target.value))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > 200 ? <p className="muted">200 articles affichés sur {shown.length} : précisez la recherche.</p> : null}
      {labels.length > 0 ? (
        <div className="label-preview">
          <Label product={labels[0]!} format={format} promotions={promotions} />
        </div>
      ) : null}
      {createPortal(
        <div className="label-print">
          <style>{`@media print {
            @page { size: ${format.sheet ? 'A4' : `${format.width}mm ${format.height}mm`}; margin: 0; }
            #root { display: none !important; }
            .label-print { display: block !important; }
          }`}</style>
          {pages.map((page, index) => (
            <div
              key={index}
              className="label-page"
              style={
                format.sheet
                  ? {
                      gridTemplateColumns: `repeat(${format.sheet.columns}, ${format.width}mm)`,
                      columnGap: `${format.sheet.gap}mm`,
                      padding: `${format.sheet.top}mm 0 0 ${format.sheet.left}mm`,
                    }
                  : undefined
              }
            >
              {page.map((product, position) =>
                product ? (
                  <Label key={position} product={product} format={format} promotions={promotions} />
                ) : (
                  <div key={position} className="label" />
                ),
              )}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </section>
  );
}
