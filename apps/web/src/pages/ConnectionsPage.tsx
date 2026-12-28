import { ApiKeysTab } from '../components/connections/ApiKeysTab';
import { AssistantTab } from '../components/connections/AssistantTab';
import { WebhooksTab } from '../components/connections/WebhooksTab';
import type { Shared } from '../components/exploitation/shared';
import { TabbedPage } from '../components/exploitation/TabbedPage';

const roles = ['owner'];
const TABS = {
  keys: { label: 'Clés d’accès', roles, render: (shared: Shared) => <ApiKeysTab {...shared} /> },
  webhooks: { label: 'Outils à prévenir', roles, render: (shared: Shared) => <WebhooksTab {...shared} /> },
  claude: { label: 'Claude', roles, render: (shared: Shared) => <AssistantTab {...shared} /> },
};

export const ConnectionsPage = () => <TabbedPage title="Connexions" tabs={TABS} />;
