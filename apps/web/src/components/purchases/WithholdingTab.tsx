import { PurchaseVatReport, TejPreview, WithholdingCertificateView, WithholdingSettings } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { useWorkspace } from '../../auth/AuthContext';
import { dayLabel, PERIOD_PRESETS, tunisDay } from '../../lib/days';
import {
  getCertificates,
  getPurchaseVat,
  getTej,
  getTejDeposit,
  getWithholdingSettings,
  recordTejDeposit,
  saveWithholdingSettings,
} from '../../lib/purchases-api';
import { formatTnd } from '../../lib/quantity';
import { downloadBlob } from '../../lib/xlsx';
import { PeriodFilter } from '../PeriodFilter';
import { ReportPrintStyle, ReportTable } from '../ReportTable';
import type { Shared } from './shared';

const saveXml = (fileName: string, xml: string) =>
  downloadBlob(fileName, new Blob([xml], { type: 'application/xml' }));

export function WithholdingTab(props: Shared) {
  const { token, fail } = props;
  const { user } = useWorkspace();
  const owner = user.roles.includes('owner');
  const [period, setPeriod] = useState(PERIOD_PRESETS[3]!.period);
  const [certificates, setCertificates] = useState<WithholdingCertificateView[]>([]);
  // Un dépôt change l’état des certificats affichés plus bas.
  const [deposits, setDeposits] = useState(0);
  const [vat, setVat] = useState<PurchaseVatReport | null>(null);

  useEffect(() => {
    if (!period.from || !period.to) return;
    let current = true;
    Promise.all([getCertificates(token, period), getPurchaseVat(token, period)]).then(([rows, report]) => {
      if (!current) return;
      setCertificates(rows);
      setVat(report);
    }, fail);
    return () => {
      current = false;
    };
  }, [deposits, fail, period, token]);

  const active = certificates.filter((certificate) => certificate.status === 'active');
  const sum = (key: 'baseHt' | 'baseVat' | 'baseTtc' | 'withheld') =>
    active.reduce((total, row) => total + Math.round(row[key] * 1000), 0) / 1000;
  const title = `du ${dayLabel(period.from)} au ${dayLabel(period.to)}`;
  return (
    <>
      <ReportPrintStyle />
      {owner || user.roles.includes('accountant') ? <TejPanel {...props} onDeposited={() => setDeposits((count) => count + 1)} /> : null}
      <section className="panel report-filters purchase-section">
        <PeriodFilter value={period} onChange={setPeriod} />
      </section>
      <div aria-busy="false">
        <ReportTable
          title={`Retenues à la source ${title}`}
          fileName={`retenues-${period.from}-${period.to}`}
          columns={[
            { header: 'Certificat', width: 12 }, { header: 'Date', width: 12 }, { header: 'Fournisseur' }, { header: 'Règlement', width: 12 },
            { header: 'Opération', width: 14 }, { header: 'Base HT', format: 'money' }, { header: 'TVA', format: 'money' },
            { header: 'Base TTC', format: 'money' }, { header: 'Taux', format: 'percent' }, { header: 'Retenue', format: 'money' }, { header: 'État', width: 16 },
          ]}
          rows={certificates.map((row) => [
            row.reference, dayLabel(row.day), row.supplierName, row.paymentReference, row.code, row.baseHt, row.baseVat, row.baseTtc,
            row.rate, row.withheld, row.status === 'cancelled' ? 'Annulé' : row.deposited ? 'Déposé sur TEJ' : 'À déposer',
          ])}
          totals={['Total', null, null, null, null, sum('baseHt'), sum('baseVat'), sum('baseTtc'), null, sum('withheld'), 'hors annulés']}
          empty="Aucune retenue sur cette période."
        />
        {vat ? (
          <ReportTable
            title={`TVA sur achats ${title}`}
            fileName={`tva-achats-${period.from}-${period.to}`}
            columns={[
              { header: 'Taux', format: 'percent' }, { header: 'Factures HT', format: 'money' }, { header: 'Avoirs HT', format: 'money' },
              { header: 'Dépenses HT', format: 'money' }, { header: 'Base nette HT', format: 'money' }, { header: 'TVA', format: 'money' },
            ]}
            rows={vat.rows.map((row) => [row.rate, row.invoicesBase, row.creditsBase, row.expensesBase, row.netBase, row.netVat])}
            totals={['Total', null, null, null, null, vat.totalVat]}
            empty="Aucune facture ni dépense sur cette période."
          />
        ) : null}
      </div>
      {owner ? <SettingsPanel {...props} /> : null}
    </>
  );
}

function TejPanel({ token, saving, run, fail, onDeposited }: Shared & { onDeposited: () => void }) {
  const [month, setMonth] = useState(tunisDay().slice(0, 7));
  const [tej, setTej] = useState<TejPreview | null>(null);
  const [downloaded, setDownloaded] = useState('');
  const [year, number] = month.split('-').map(Number) as [number, number];

  const load = useCallback(async () => {
    if (month) await getTej(token, year, number).then(setTej, fail);
  }, [fail, month, number, token, year]);
  useEffect(() => {
    void load();
  }, [load]);

  const record = async () => {
    const saved = await run(() => recordTejDeposit(token, year, number, downloaded), 'Dépôt noté : les prochains changements du mois iront dans un fichier rectificatif.');
    if (saved) {
      setDownloaded('');
      onDeposited();
    }
    await load();
  };
  return (
    <section className="panel report-filters">
      <div className="panel-toolbar">
        <div>
          <h2>Fichier TEJ</h2>
          <p className="muted">
            Certificats à déposer sur tej.finances.gov.tn avant la fin du mois qui suit le paiement. L’application
            prépare le fichier ; vous le déposez vous-même.
          </p>
        </div>
      </div>
      <div className="form-grid stock-line">
        <label>
          Mois des paiements
          <input type="month" max={tunisDay().slice(0, 7)} value={month} onChange={(event) => { setMonth(event.target.value); setDownloaded(''); }} />
        </label>
      </div>
      {tej ? (
        <>
          <p className="purchase-text">
            {tej.added + tej.cancelled === 0
              ? 'Rien à déposer pour ce mois.'
              : `${tej.act === 0 ? 'Déclaration initiale' : 'Déclaration rectificative'} : ${tej.added} certificat(s) à ajouter (${formatTnd(tej.withheld)} retenus)${tej.cancelled ? `, ${tej.cancelled} à annuler` : ''}.`}
          </p>
          {tej.problems.length > 0 ? (
            <div className="notice error-notice">
              <ul>{tej.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
            </div>
          ) : null}
          {tej.xml ? (
            <div className="report-actions">
              <button type="button" className="primary-button" onClick={() => { saveXml(tej.fileName, tej.xml!); setDownloaded(tej.fingerprint!); }}>
                Télécharger {tej.fileName}
              </button>
              <button type="button" className="secondary-button" disabled={saving || downloaded !== tej.fingerprint} onClick={() => void record()}>
                J’ai déposé ce fichier sur TEJ
              </button>
            </div>
          ) : null}
          {tej.deposits.map((deposit) => (
            <p key={deposit.id} className="muted purchase-text">
              Déposé : {deposit.fileName}, noté par {deposit.createdByName}{' '}
              <button type="button" className="text-button" onClick={() => void getTejDeposit(token, deposit.id).then((file) => saveXml(file.fileName, file.xml), fail)}>
                Télécharger
              </button>
            </p>
          ))}
        </>
      ) : null}
    </section>
  );
}

function SettingsPanel({ token, saving, run, fail }: Shared) {
  const [settings, setSettings] = useState<WithholdingSettings | null>(null);
  useEffect(() => {
    getWithholdingSettings(token).then(setSettings, fail);
  }, [fail, token]);
  if (!settings) return null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(
      () =>
        saveWithholdingSettings(token, {
          enabled: settings.enabled,
          personType: settings.personType,
          operations: settings.operations.map(({ code, rate, threshold }) => ({ code, rate, threshold })),
        }),
      'Réglages enregistrés.',
    );
    if (saved) setSettings(saved);
  };
  const patchOperation = (code: string, change: { rate?: number; threshold?: number }) =>
    setSettings({
      ...settings,
      operations: settings.operations.map((operation) => (operation.code === code ? { ...operation, ...change } : operation)),
    });
  return (
    <form className="panel report-filters purchase-section" onSubmit={(event) => void submit(event)}>
      <h2>Réglages de la retenue</h2>
      <p className="muted">
        Taux relevés dans le cahier des charges TEJ de septembre 2026. Faites-les confirmer par votre
        expert-comptable avant d’activer la retenue.
      </p>
      <label className="purchase-check">
        <input type="checkbox" checked={settings.enabled} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
        {' '}L’entreprise pratique la retenue à la source
      </label>
      <div className="form-grid stock-line">
        <label>
          L’entreprise est
          <select value={settings.personType ?? ''} onChange={(event) => setSettings({ ...settings, personType: (event.target.value || null) as WithholdingSettings['personType'] })}>
            <option value="">Non précisé</option>
            <option value="PM">une personne morale (société)</option>
            <option value="PP">une personne physique</option>
          </select>
        </label>
        <label>Matricule fiscal<input disabled value={settings.taxId ?? 'Non renseigné'} /><small>Se modifie dans « Conformité fiscale ».</small></label>
      </div>
      <div className="table-scroll">
        <table className="purchase-lines">
          <thead><tr><th>Code</th><th>Opération</th><th>Taux %</th><th>Seuil TTC</th></tr></thead>
          <tbody>
            {settings.operations.map((operation) => (
              <tr key={operation.code}>
                <td>{operation.code}</td>
                <td>{operation.label}</td>
                <td>
                  <input aria-label={`Taux ${operation.code}`} type="number" min="0" max="100" step="0.01" required value={operation.rate} onChange={(event) => patchOperation(operation.code, { rate: Number(event.target.value) })} />
                  {operation.rate !== operation.officialRate ? <small className="muted"> publié : {operation.officialRate} %</small> : null}
                </td>
                <td><input aria-label={`Seuil ${operation.code}`} type="number" min="0" step="0.001" required value={operation.threshold} onChange={(event) => patchOperation(operation.code, { threshold: Number(event.target.value) })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="modal-actions"><button type="submit" className="primary-button" disabled={saving}>Enregistrer les réglages</button></div>
    </form>
  );
}
