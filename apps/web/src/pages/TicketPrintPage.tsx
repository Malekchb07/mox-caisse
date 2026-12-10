import type { FiscalTicket } from '@caisse/types';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { getFiscalTicket, printFiscalTicketOnNetwork } from '../lib/api';

/**
 * Ticket fiscal imprimable depuis le navigateur. Fonctionne avec toute
 * imprimante thermique installée sous Windows (80 mm par défaut, 58 mm avec
 * ?width=32), ou envoie le ticket à l'imprimante réseau de l'établissement.
 */
export function TicketPrintPage() {
  const { recordId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const { token } = useAuth();
  const navigate = useNavigate();
  const width = Number(searchParams.get('width') ?? 48) === 32 ? 32 : 48;
  const autoPrint = searchParams.get('print') === '1';
  const [ticket, setTicket] = useState<FiscalTicket | null>(null);
  const [error, setError] = useState('');
  const [networkStatus, setNetworkStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    getFiscalTicket(token, recordId, width)
      .then((loaded) => {
        if (cancelled) return;
        setTicket(loaded);
        if (autoPrint) window.setTimeout(() => window.print(), 300);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Ticket introuvable.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, recordId, width, autoPrint]);

  const printOnNetwork = async () => {
    setNetworkStatus('Envoi à l’imprimante…');
    try {
      await printFiscalTicketOnNetwork(token, recordId);
      setNetworkStatus('Ticket envoyé à l’imprimante réseau.');
    } catch (printError) {
      setNetworkStatus(
        printError instanceof Error ? printError.message : 'Impression réseau impossible.',
      );
    }
  };

  if (error) return <div className="ticket-page"><div className="notice error-notice">{error}</div></div>;
  if (!ticket) return <div className="ticket-page"><div className="empty-state">Chargement du ticket…</div></div>;

  return (
    <div className="ticket-page">
      <div className="ticket-actions no-print">
        <button type="button" className="primary-button" onClick={() => window.print()}>
          Imprimer
        </button>
        <button type="button" className="secondary-button" onClick={() => void printOnNetwork()}>
          Imprimante réseau
        </button>
        <Link className="secondary-button" to={`?width=${width === 48 ? 32 : 48}`} replace>
          Format {width === 48 ? '58 mm' : '80 mm'}
        </Link>
        <button type="button" className="secondary-button" onClick={() => navigate(-1)}>
          Retour
        </button>
        {networkStatus ? <span className="muted">{networkStatus}</span> : null}
      </div>
      <article className={`thermal-ticket ${width === 32 ? 'ticket-58' : 'ticket-80'}`}>
        <pre>{ticket.lines.join('\n')}</pre>
        <img className="ticket-qr" src={ticket.qrDataUrl} alt={`QR code du ticket ${ticket.ticketNumber}`} />
      </article>
    </div>
  );
}
