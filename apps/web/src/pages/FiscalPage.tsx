import { FormEvent, Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useRegisters } from '../auth/RegisterContext';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import {
  AdminBranch,
  AdminCompany,
  closeFiscalDay,
  FiscalAuditEvent,
  FiscalClosure,
  FiscalComplianceStatus,
  FiscalRecordRow,
  FiscalVerification,
  FiscalXReport,
  formatMillimes,
  getAdminBranches,
  getAdminCompany,
  getFiscalAudit,
  getFiscalClosures,
  getFiscalRecords,
  getFiscalStatus,
  getFiscalXReport,
  getFiscalTransmissions,
  createCashRegister,
  updateCashRegister,
  processFiscalTransmissions,
  requeueFiscalTransmissions,
  type FiscalTransmissionOverview,
  TaxBreakdownEntry,
  PaymentBreakdownEntry,
  UserBreakdownEntry,
  updateBranchFiscalDevice,
  updateFiscalIdentity,
  verifyFiscalChain,
} from '../lib/api';

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Espèces',
  card: 'Carte',
  mobile: 'Mobile',
};

const OPERATION_LABELS: Record<string, string> = {
  sale: 'Vente',
  refund: 'Remboursement',
  training: 'Formation',
};

const TRANSMISSION_LABELS: Record<string, string> = {
  not_configured: 'Non configurée',
  pending: 'En attente',
  transmitted: 'Transmise',
  failed: 'Échec (nouvel essai prévu)',
  rejected: 'Refusée par la plateforme',
};

const AUDIT_LABELS: Record<string, string> = {
  ticket_copy: 'Réimpression (copie)',
  daily_closure: 'Clôture journalière',
  chain_verification: 'Vérification d’intégrité',
  fiscal_identity_changed: 'Identité fiscale modifiée',
  fiscal_device_changed: 'Module fiscal / caisse modifié',
  late_offline_sale: 'Vente hors ligne synchronisée en retard',
  late_voucher_conflict: 'Bon d’achat déjà utilisé, vente hors ligne gardée',
  offline_price_override: 'Prix hors ligne validé par un responsable',
  transmission_failure: 'Échec de transmission',
  transmission_outage_started: 'Liaison avec la plateforme interrompue',
  transmission_outage_24h: 'Liaison interrompue depuis plus de 24 h',
  transmission_outage_72h: 'Liaison interrompue depuis plus de 72 h (art. 13)',
  transmission_outage_annual_limit: 'Plus de 10 jours de panne dans l’année (art. 13)',
  transmission_restored: 'Liaison rétablie',
  transmission_rejected: 'Document refusé par la plateforme',
  transmission_requeued: 'Documents refusés remis en file',
};

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat('fr-TN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}

const paymentLabel = (entry: { method: string; label?: string }) =>
  entry.label ?? PAYMENT_LABELS[entry.method] ?? entry.method;

function UserBreakdownTable({
  users,
  paymentBreakdown,
}: {
  users: UserBreakdownEntry[];
  paymentBreakdown: PaymentBreakdownEntry[];
}) {
  const methods = [...new Set(users.flatMap((user) => Object.keys(user.payments)))].sort();
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Utilisateur</th>
            <th>Ventes</th>
            <th>Remb.</th>
            {methods.map((method) => (
              <th key={method}>
                {paymentLabel(
                  paymentBreakdown.find((entry) => entry.method === method) ?? { method },
                )}
              </th>
            ))}
            <th>Net TTC</th>
            <th>Copies</th>
            <th>Formation</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr key={user.userId ?? 'unknown'}>
              <td>{user.name}</td>
              <td>
                {user.saleCount} · {formatMillimes(user.salesMillimes)}
              </td>
              <td>
                {user.refundCount} · {formatMillimes(user.refundsMillimes)}
              </td>
              {methods.map((method) => (
                <td key={method}>{formatMillimes(user.payments[method] ?? 0)}</td>
              ))}
              <td>
                <strong>{formatMillimes(user.netMillimes)}</strong>
              </td>
              <td>{user.copyCount}</td>
              <td>{user.trainingCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BreakdownTables({
  taxBreakdown,
  paymentBreakdown,
  userBreakdown,
}: {
  taxBreakdown: TaxBreakdownEntry[];
  paymentBreakdown: PaymentBreakdownEntry[];
  userBreakdown?: UserBreakdownEntry[];
}) {
  return (
    <>
    <div className="fiscal-breakdowns">
      <table>
        <thead>
          <tr>
            <th>Taux TVA</th>
            <th>Base HT</th>
            <th>TVA</th>
            <th>TTC</th>
          </tr>
        </thead>
        <tbody>
          {taxBreakdown.map((entry) => (
            <tr key={entry.rate}>
              <td>{entry.rate} %</td>
              <td>{formatMillimes(entry.htMillimes)}</td>
              <td>{formatMillimes(entry.taxMillimes)}</td>
              <td>{formatMillimes(entry.ttcMillimes)}</td>
            </tr>
          ))}
          {taxBreakdown.length === 0 ? (
            <tr>
              <td colSpan={4} className="cell-muted">
                Aucune opération.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <table>
        <thead>
          <tr>
            <th>Paiement</th>
            <th>Ventes</th>
            <th>Remboursements</th>
            <th>Net</th>
          </tr>
        </thead>
        <tbody>
          {paymentBreakdown.map((entry) => (
            <tr key={entry.method}>
              <td>{paymentLabel(entry)}</td>
              <td>{formatMillimes(entry.salesMillimes)}</td>
              <td>{formatMillimes(entry.refundsMillimes)}</td>
              <td>{formatMillimes(entry.netMillimes)}</td>
            </tr>
          ))}
          {paymentBreakdown.length === 0 ? (
            <tr>
              <td colSpan={4} className="cell-muted">
                Aucun paiement.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
    {userBreakdown && userBreakdown.length > 0 ? (
      <>
        <h3>Par utilisateur (caissier, vendeur, serveur)</h3>
        <UserBreakdownTable users={userBreakdown} paymentBreakdown={paymentBreakdown} />
      </>
    ) : null}
    </>
  );
}

export function FiscalPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const roles = workspace.user.roles;
  const isOwner = roles.includes('owner');
  const canClose = roles.includes('owner') || roles.includes('manager');
  const { registers, reload: reloadRegisters } = useRegisters();
  const registerNames = new Map(registers.map((register) => [register.id, register.name]));
  const multiRegister = registers.filter((register) => register.isActive).length > 1;

  const [status, setStatus] = useState<FiscalComplianceStatus | null>(null);
  const [xReport, setXReport] = useState<FiscalXReport | null>(null);
  const [closures, setClosures] = useState<FiscalClosure[]>([]);
  const [records, setRecords] = useState<FiscalRecordRow[]>([]);
  const [audit, setAudit] = useState<FiscalAuditEvent[]>([]);
  const [transmissions, setTransmissions] = useState<FiscalTransmissionOverview | null>(null);
  const [verification, setVerification] = useState<FiscalVerification | null>(null);
  const [company, setCompany] = useState<AdminCompany | null>(null);
  const [branch, setBranch] = useState<AdminBranch | null>(null);
  const [expandedClosure, setExpandedClosure] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextStatus, nextX, nextClosures, nextRecords, nextAudit, nextTransmissions] = await Promise.all([
        getFiscalStatus(token),
        getFiscalXReport(token),
        getFiscalClosures(token),
        getFiscalRecords(token),
        getFiscalAudit(token),
        getFiscalTransmissions(token),
      ]);
      setTransmissions(nextTransmissions);
      setStatus(nextStatus);
      setXReport(nextX);
      setClosures(nextClosures);
      setRecords(nextRecords.items);
      setAudit(nextAudit);
      if (canClose) {
        const [nextCompany, branches] = await Promise.all([
          getAdminCompany(token),
          getAdminBranches(token),
        ]);
        setCompany(nextCompany);
        setBranch(branches.find((item) => item.id === workspace.branch.id) ?? null);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [token, canClose, workspace.branch.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setMessage(await action());
      await load();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Opération impossible.');
    } finally {
      setBusy(false);
    }
  };

  const closeDay = (registerId: string, registerName: string) => {
    if (
      !window.confirm(
        `Clôturer la journée de la caisse « ${registerName} » ? Le rapport Z est définitif et ne pourra plus être modifié.`,
      )
    ) {
      return;
    }
    void run(async () => {
      const closure = await closeFiscalDay(token, registerId);
      return `${registerName} : clôture n° ${closure.number} du ${closure.businessDate} enregistrée.`;
    });
  };

  const addRegister = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    void run(async () => {
      const created = await createCashRegister(token, {
        name: text('name'),
        code: text('code'),
        fiscalModuleId: text('fiscalModuleId') || null,
      });
      form.reset();
      await reloadRegisters();
      return `Caisse « ${created.name} » ajoutée. Elle démarre son propre journal à 00000001.`;
    });
  };

  const saveRegister = (event: FormEvent<HTMLFormElement>, id: string) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    void run(async () => {
      await updateCashRegister(token, id, {
        name: text('name'),
        code: text('code'),
        fiscalModuleId: text('fiscalModuleId') || null,
      });
      await reloadRegisters();
      return 'Caisse enregistrée. La modification est tracée dans le journal d’audit.';
    });
  };

  const toggleRegister = (id: string, isActive: boolean) =>
    void run(async () => {
      const updated = await updateCashRegister(token, id, { isActive });
      await reloadRegisters();
      return isActive ? `Caisse « ${updated.name} » réactivée.` : `Caisse « ${updated.name} » désactivée.`;
    });

  const verify = () =>
    void run(async () => {
      const result = await verifyFiscalChain(token);
      setVerification(result);
      return result.valid
        ? `Journal intègre : ${result.checkedRecords} ticket(s) et ${result.checkedClosures} clôture(s) vérifiés.`
        : `ALERTE : ${result.anomalies.length} anomalie(s) détectée(s) dans le journal fiscal.`;
    });

  const saveIdentity = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!company || !branch) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim() || null;
    void run(async () => {
      await updateFiscalIdentity(token, {
        legalName: text('legalName'),
        tradeName: text('tradeName'),
        taxId: text('taxId'),
        address: text('companyAddress'),
        phone: text('phone'),
      });
      await updateBranchFiscalDevice(token, branch.id, {
        address: text('branchAddress'),
        receiptPrinterHost: text('receiptPrinterHost'),
      });
      return 'Identité fiscale enregistrée. Chaque modification est tracée dans le journal d’audit.';
    });
  };

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Fiscalité</p>
          <h1>Conformité fiscale</h1>
          <p className="muted">
            Journal inaltérable, rapports X/Z et préparation à l’homologation NACEF (décret
            2019-1126).
          </p>
        </div>
        <button
          type="button"
          className="secondary-button refresh-button"
          onClick={() => void load()}
          disabled={loading}
        >
          ↻ Actualiser
        </button>
      </div>

      {error ? <div className="notice error-notice">{error}</div> : null}
      {message ? <div className="notice">{message}</div> : null}

      {status ? (
        <section className="metric-row">
          <article className="metric-card">
            <span>État de conformité</span>
            <strong className={status.compliant ? 'fiscal-ok' : 'fiscal-ko'}>
              {status.compliant ? 'Conforme' : 'À compléter'}
            </strong>
            <small>
              {status.checks.filter((check) => check.ok).length} / {status.checks.length} contrôles
            </small>
          </article>
          <article className="metric-card">
            <span>{status.lastSequence === null ? 'Caisses' : 'Dernier ticket'}</span>
            <strong>
              {status.lastSequence === null
                ? `${status.registers.length} caisses`
                : String(status.lastSequence).padStart(8, '0')}
            </strong>
            <small>Grand total {formatMillimes(status.grandTotalMillimes)}</small>
          </article>
          <article className="metric-card">
            <span>Dernière clôture Z</span>
            <strong>{status.lastClosure ? `n° ${status.lastClosure.number}` : '—'}</strong>
            <small>{status.lastClosure?.businessDate ?? 'Aucune clôture'}</small>
          </article>
          <article className="metric-card">
            <span>Transmission</span>
            <strong>
              {!status.transmissionGateway
                ? 'Non configurée'
                : transmissions?.outageStartedAt
                  ? 'Interrompue'
                  : 'Active'}
            </strong>
            <small>{status.pendingTransmissions} élément(s) non transmis</small>
          </article>
        </section>
      ) : null}

      {status ? (
        <section className="panel">
          <div className="panel-toolbar">
            <div>
              <h2>Contrôles de conformité</h2>
              <p className="muted">
                La transmission officielle exige l’homologation de la caisse et l’accréditation du
                fournisseur auprès du ministère des Finances (homologation.nacef.tn).
              </p>
            </div>
          </div>
          <ul className="compliance-list">
            {status.checks.map((check) => (
              <li key={check.code} className={check.ok ? 'check-ok' : 'check-ko'}>
                <span aria-hidden="true">{check.ok ? '✓' : '!'}</span> {check.label}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {transmissions ? (
        <section className="panel">
          <div className="panel-toolbar">
            <div>
              <h2>Liaison avec la plateforme du ministère</h2>
              <p className="muted">
                {transmissions.configured
                  ? `Passerelle : ${transmissions.gateway}. Les tickets partent dans l’ordre ; en cas de panne, ils sont conservés et renvoyés automatiquement.`
                  : 'Aucune passerelle configurée : les tickets restent conservés, chaînés et prêts à partir dès le raccordement (homologation NACEF requise).'}
              </p>
            </div>
            {transmissions.configured && canClose ? (
              <div className="header-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const result = await processFiscalTransmissions(token);
                      return `${result.transmitted} transmis, ${result.failed} en échec, ${result.rejected} refusé(s).`;
                    })
                  }
                >
                  Transmettre maintenant
                </button>
                {isOwner && transmissions.rejected.length > 0 ? (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const result = await requeueFiscalTransmissions(token);
                        return `${result.records} ticket(s) et ${result.closures} clôture(s) remis en file.`;
                      })
                    }
                  >
                    Remettre en file les refus
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="metric-row">
            <article className="metric-card">
              <span>Tickets transmis</span>
              <strong>{transmissions.records.transmitted ?? 0}</strong>
              <small>
                {(transmissions.records.pending ?? 0) +
                  (transmissions.records.failed ?? 0) +
                  (transmissions.records.not_configured ?? 0)}{' '}
                en attente
              </small>
            </article>
            <article className="metric-card">
              <span>Dernier envoi réussi</span>
              <strong>{transmissions.lastSuccessAt ? formatDateTime(transmissions.lastSuccessAt) : '—'}</strong>
              <small>{transmissions.lastError ?? 'Aucune erreur'}</small>
            </article>
            <article className="metric-card">
              <span>Jours de panne cette année</span>
              <strong>
                {transmissions.outageDaysThisYear} / {transmissions.maxOutageDaysPerYear}
              </strong>
              <small>
                {transmissions.outageStartedAt
                  ? `Panne en cours depuis le ${formatDateTime(transmissions.outageStartedAt)}`
                  : 'Art. 13 : réparation sous 3 jours'}
              </small>
            </article>
          </div>
          {transmissions.registers.length > 1 ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Caisse</th>
                    <th>Transmis</th>
                    <th>En attente</th>
                    <th>Dernier envoi réussi</th>
                    <th>Jours de panne</th>
                  </tr>
                </thead>
                <tbody>
                  {transmissions.registers.map((entry) => (
                    <tr key={entry.registerId}>
                      <td>
                        <strong>{entry.name}</strong> <span className="cell-muted">{entry.code}</span>
                      </td>
                      <td>{entry.records.transmitted ?? 0}</td>
                      <td>
                        {(entry.records.pending ?? 0) +
                          (entry.records.failed ?? 0) +
                          (entry.records.not_configured ?? 0) +
                          (entry.records.rejected ?? 0)}
                      </td>
                      <td className="cell-muted">
                        {entry.lastSuccessAt ? formatDateTime(entry.lastSuccessAt) : '—'}
                      </td>
                      <td>
                        {entry.outageDaysThisYear} / {transmissions.maxOutageDaysPerYear}
                        {entry.outageStartedAt ? ' · panne en cours' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {transmissions.rejected.length > 0 ? (
            <div className="notice error-notice">
              {transmissions.rejected.length} ticket(s) refusé(s) par la plateforme — la file est
              bloquée pour garder l’ordre. Premier refus : {transmissions.rejected[0].registerName ?? ''} n°{' '}
              {transmissions.rejected[0].ticketNumber} (
              {transmissions.rejected[0].transmissionError ?? 'sans détail'}).
            </div>
          ) : null}
          {transmissions.recentOutages.length > 0 ? (
            <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Début de panne</th>
                  <th>Fin</th>
                  <th>Dernière erreur</th>
                </tr>
              </thead>
              <tbody>
                {transmissions.recentOutages.map((outage) => (
                  <tr key={outage.startedAt}>
                    <td>{formatDateTime(outage.startedAt)}</td>
                    <td>{outage.endedAt ? formatDateTime(outage.endedAt) : 'En cours'}</td>
                    <td>{outage.lastError ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {xReport ? (
        <section className="panel">
          <div className="panel-toolbar">
            <div>
              <h2>Journée en cours (rapport X)</h2>
              <p className="muted">
                {xReport.recordCount} ticket(s) non clôturé(s)
                {xReport.oldestUnclosedAt
                  ? ` depuis le ${formatDateTime(xReport.oldestUnclosedAt)}`
                  : ''}
              </p>
            </div>
            {canClose && xReport.registerBreakdown.length === 1 ? (
              <button
                type="button"
                className="primary-button"
                onClick={() =>
                  closeDay(xReport.registerBreakdown[0].registerId, xReport.registerBreakdown[0].name)
                }
                disabled={busy}
              >
                Clôturer la journée (Z)
              </button>
            ) : null}
          </div>
          {xReport.registerBreakdown.length > 1 ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Caisse</th>
                    <th>Tickets non clôturés</th>
                    <th>N° de … à …</th>
                    <th>Net TTC</th>
                    <th>Depuis</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {xReport.registerBreakdown.map((entry) => (
                    <tr key={entry.registerId}>
                      <td>
                        <strong>{entry.name}</strong> <span className="cell-muted">{entry.code}</span>
                      </td>
                      <td>{entry.recordCount}</td>
                      <td className="mono">
                        {entry.firstSequence === null
                          ? '—'
                          : `${String(entry.firstSequence).padStart(8, '0')} → ${String(entry.lastSequence).padStart(8, '0')}`}
                      </td>
                      <td className="price-cell">{formatMillimes(entry.netTtcMillimes)}</td>
                      <td className="cell-muted">
                        {entry.oldestUnclosedAt ? formatDateTime(entry.oldestUnclosedAt) : '—'}
                      </td>
                      <td>
                        {canClose ? (
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => closeDay(entry.registerId, entry.name)}
                            disabled={busy}
                          >
                            Clôture Z
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <div className="metric-row">
            <article className="metric-card">
              <span>Ventes</span>
              <strong>{formatMillimes(xReport.salesTtcMillimes)}</strong>
              <small>{xReport.saleCount} ticket(s)</small>
            </article>
            <article className="metric-card">
              <span>Remboursements</span>
              <strong>{formatMillimes(xReport.refundsTtcMillimes)}</strong>
              <small>{xReport.refundCount} ticket(s)</small>
            </article>
            <article className="metric-card">
              <span>Net TTC</span>
              <strong>{formatMillimes(xReport.netTtcMillimes)}</strong>
              <small>dont TVA {formatMillimes(xReport.netTaxMillimes)}</small>
            </article>
            <article className="metric-card">
              <span>Copies</span>
              <strong>{xReport.copyCount}</strong>
              <small>réimpressions</small>
            </article>
            <article className="metric-card">
              <span>Formation</span>
              <strong>{xReport.trainingCount ?? 0}</strong>
              <small>
                sans valeur fiscale · {formatMillimes(xReport.trainingTtcMillimes ?? 0)}
              </small>
            </article>
          </div>
          <BreakdownTables
            taxBreakdown={xReport.taxBreakdown}
            paymentBreakdown={xReport.paymentBreakdown}
            userBreakdown={xReport.userBreakdown}
          />
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Clôtures journalières (rapports Z)</h2>
            <p className="muted">Chaque clôture est chaînée à la précédente et non modifiable.</p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {multiRegister ? <th>Caisse</th> : null}
                <th>N°</th>
                <th>Journée</th>
                <th>Tickets</th>
                <th>Net TTC</th>
                <th>TVA</th>
                <th>Empreinte</th>
                <th>Transmission</th>
              </tr>
            </thead>
            <tbody>
              {closures.map((closure) => (
                <Fragment key={closure.id}>
                  <tr>
                    {multiRegister ? <td>{registerNames.get(closure.registerId) ?? '—'}</td> : null}
                    <td>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          setExpandedClosure((current) =>
                            current === closure.id ? null : closure.id,
                          )
                        }
                      >
                        Z{String(closure.number).padStart(4, '0')}
                      </button>
                    </td>
                    <td>{closure.businessDate}</td>
                    <td>{closure.recordCount}</td>
                    <td className="price-cell">{formatMillimes(closure.netTtcMillimes)}</td>
                    <td>{formatMillimes(closure.netTaxMillimes)}</td>
                    <td className="cell-muted mono">{closure.hash.slice(0, 12)}</td>
                    <td>{TRANSMISSION_LABELS[closure.transmissionStatus] ?? closure.transmissionStatus}</td>
                  </tr>
                  {expandedClosure === closure.id ? (
                    <tr>
                      <td colSpan={7}>
                        <p className="muted">
                          Tickets {closure.firstSequence ?? '—'} à {closure.lastSequence ?? '—'} ·{' '}
                          {closure.saleCount} vente(s), {closure.refundCount} remboursement(s),{' '}
                          {closure.copyCount} copie(s), {closure.trainingCount ?? 0} ticket(s) de
                          formation · clôturée le{' '}
                          {formatDateTime(closure.createdAt)} · grand total{' '}
                          {formatMillimes(closure.grandTotalMillimes)}
                        </p>
                        <BreakdownTables
                          taxBreakdown={closure.taxBreakdown}
                          paymentBreakdown={closure.paymentBreakdown}
                          userBreakdown={closure.userBreakdown}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
              {closures.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty-state">Aucune clôture enregistrée.</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Journal des tickets</h2>
            <p className="muted">50 derniers tickets numérotés de l’établissement.</p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {multiRegister ? <th>Caisse</th> : null}
                <th>Ticket</th>
                <th>Opération</th>
                <th>Date</th>
                <th>Total TTC</th>
                <th>TVA</th>
                <th>Transmission</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {records.map((record) => (
                <tr key={record.id}>
                  {multiRegister ? <td>{registerNames.get(record.registerId) ?? '—'}</td> : null}
                  <td className="mono">{record.ticketNumber}</td>
                  <td>
                    {OPERATION_LABELS[record.operationType] ?? record.operationType}
                    {record.ticketType === 'copy' ? ' (copie)' : ''}
                  </td>
                  <td className="cell-muted">{formatDateTime(record.operationAt)}</td>
                  <td className="price-cell">{formatMillimes(record.totalTtcMillimes)}</td>
                  <td>{formatMillimes(record.totalTaxMillimes)}</td>
                  <td>{TRANSMISSION_LABELS[record.transmissionStatus] ?? record.transmissionStatus}</td>
                  <td>
                    <Link className="text-button" to={`/tickets/${record.id}`}>
                      Voir / imprimer
                    </Link>
                  </td>
                </tr>
              ))}
              {records.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty-state">Aucun ticket fiscal.</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Intégrité et traces</h2>
            <p className="muted">
              Recalcule l’empreinte de chaque ticket et de chaque clôture pour détecter toute
              altération.
            </p>
          </div>
          <button type="button" className="secondary-button" onClick={verify} disabled={busy}>
            Vérifier le journal
          </button>
        </div>
        {verification && !verification.valid ? (
          <ul className="compliance-list">
            {verification.anomalies.map((anomaly, index) => (
              <li key={index} className="check-ko">
                ! {anomaly.detail}
                {anomaly.sequence ? ` (ticket ${anomaly.sequence})` : ''}
                {anomaly.number ? ` (clôture ${anomaly.number})` : ''}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Événement</th>
                <th>Niveau</th>
              </tr>
            </thead>
            <tbody>
              {audit.slice(0, 30).map((event) => (
                <tr key={event.id}>
                  <td className="cell-muted">{formatDateTime(event.createdAt)}</td>
                  <td>{AUDIT_LABELS[event.type] ?? event.type}</td>
                  <td>
                    <span className={`audit-${event.severity}`}>
                      {event.severity === 'alarm'
                        ? 'Alarme'
                        : event.severity === 'warning'
                          ? 'Avertissement'
                          : 'Information'}
                    </span>
                  </td>
                </tr>
              ))}
              {audit.length === 0 ? (
                <tr>
                  <td colSpan={3}>
                    <div className="empty-state">Aucune trace.</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {company && branch ? (
        <section className="panel">
          <div className="panel-toolbar">
            <div>
              <h2>Identité fiscale et matériel</h2>
              <p className="muted">
                Mentions imprimées sur chaque ticket (art. 7).{' '}
                {isOwner ? '' : 'Seul le propriétaire peut les modifier.'}
              </p>
            </div>
          </div>
          <form className="form-grid" onSubmit={saveIdentity}>
            <fieldset disabled={!isOwner || busy} className="form-wide fiscal-fieldset">
              <label>
                Raison sociale
                <input name="legalName" defaultValue={company.legalName ?? ''} maxLength={200} />
              </label>
              <label>
                Nom commercial
                <input name="tradeName" defaultValue={company.tradeName ?? ''} maxLength={160} />
              </label>
              <label>
                Matricule fiscal
                <input
                  name="taxId"
                  defaultValue={company.taxId ?? ''}
                  placeholder="1234567/A/M/000"
                />
              </label>
              <label>
                Téléphone
                <input name="phone" defaultValue={company.phone ?? ''} maxLength={40} />
              </label>
              <label className="form-wide">
                Adresse du siège
                <input name="companyAddress" defaultValue={company.address ?? ''} maxLength={300} />
              </label>
              <label className="form-wide">
                Adresse de l’établissement ({branch.name})
                <input name="branchAddress" defaultValue={branch.address ?? ''} maxLength={300} />
              </label>
              <label className="form-wide">
                Imprimante réseau (ESC/POS)
                <input
                  name="receiptPrinterHost"
                  defaultValue={branch.receiptPrinterHost ?? ''}
                  placeholder="192.168.1.50:9100"
                />
              </label>
            </fieldset>
            {isOwner ? (
              <div className="modal-actions form-wide">
                <button type="submit" className="primary-button" disabled={busy}>
                  Enregistrer
                </button>
              </div>
            ) : null}
          </form>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Caisses de l’établissement</h2>
            <p className="muted">
              Chaque caisse a son numéro de série, son module fiscal, sa numérotation de tickets, sa
              clôture Z et son tiroir. Chaque poste choisit sa caisse dans le menu de gauche.
              {isOwner ? '' : ' Seul le propriétaire peut les modifier.'}
            </p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Nom</th>
                <th>N° de série</th>
                <th>Module fiscal (NACEF)</th>
                <th>Dernier ticket</th>
                <th>État</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {registers.map((register) => {
                const info = status?.registers.find((row) => row.id === register.id);
                const formId = `register-${register.id}`;
                return (
                  <tr key={register.id}>
                    <td>
                      <input form={formId} name="name" defaultValue={register.name} disabled={!isOwner || busy} maxLength={80} />
                    </td>
                    <td>
                      <input form={formId} name="code" defaultValue={register.code} disabled={!isOwner || busy} maxLength={64} />
                    </td>
                    <td>
                      <input
                        form={formId}
                        name="fiscalModuleId"
                        defaultValue={register.fiscalModuleId ?? ''}
                        disabled={!isOwner || busy}
                        maxLength={64}
                        placeholder="Attribué à l’homologation"
                      />
                    </td>
                    <td className="mono">
                      {info ? String(info.lastSequence).padStart(8, '0') : '—'}
                    </td>
                    <td>{register.isActive ? 'Active' : 'Désactivée'}</td>
                    <td>
                      {isOwner ? (
                        <form id={formId} className="row-actions" onSubmit={(event) => saveRegister(event, register.id)}>
                          <button type="submit" className="secondary-button" disabled={busy}>
                            Enregistrer
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            disabled={busy}
                            onClick={() => toggleRegister(register.id, !register.isActive)}
                          >
                            {register.isActive ? 'Désactiver' : 'Réactiver'}
                          </button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {isOwner ? (
          <form className="form-grid" onSubmit={addRegister}>
            <label>
              Nom de la nouvelle caisse
              <input name="name" required maxLength={80} placeholder="Caisse 2" />
            </label>
            <label>
              N° de série
              <input name="code" required maxLength={64} placeholder="SN-0002" />
            </label>
            <label>
              Module fiscal (NACEF)
              <input name="fiscalModuleId" maxLength={64} placeholder="Facultatif avant homologation" />
            </label>
            <div className="modal-actions">
              <button type="submit" className="primary-button" disabled={busy}>
                Ajouter la caisse
              </button>
            </div>
          </form>
        ) : null}
      </section>
    </BackofficeLayout>
  );
}
