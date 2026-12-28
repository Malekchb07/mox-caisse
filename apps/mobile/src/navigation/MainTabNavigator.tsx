import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { WorkspaceModule } from '@caisse/types';
import { Text } from 'react-native';

import { useAuth, useWorkspace } from '../context/AuthContext';
import { useNewOrders } from '../hooks/useNewOrders';
import BackofficeHomeScreen from '../screens/backoffice/BackofficeHomeScreen';
import ClientFormScreen from '../screens/clients/ClientFormScreen';
import ClientsListScreen from '../screens/clients/ClientsListScreen';
import HospitalityFloorScreen from '../screens/hospitality/HospitalityFloorScreen';
import KitchenDisplayScreen from '../screens/kitchen/KitchenDisplayScreen';
import OrdersScreen from '../screens/orders/OrdersScreen';
import POSScreen from '../screens/POSScreen';
import ProductFormScreen from '../screens/products/ProductFormScreen';
import ProductsListScreen from '../screens/products/ProductsListScreen';
import ReportsScreen from '../screens/reports/ReportsScreen';
import SaleDetailScreen from '../screens/sales/SaleDetailScreen';
import SalesHistoryScreen from '../screens/sales/SalesHistoryScreen';
import SettingsScreen from '../screens/settings/SettingsScreen';
import { colors } from '../theme/styles';
import type {
  ClientsStackParamList,
  MainTabParamList,
  ProductsStackParamList,
  SalesStackParamList,
} from './types';

const Tab = createBottomTabNavigator<MainTabParamList>();
const ProductsStack = createNativeStackNavigator<ProductsStackParamList>();
const SalesStack = createNativeStackNavigator<SalesStackParamList>();
const ClientsStack = createNativeStackNavigator<ClientsStackParamList>();

const headerOptions = {
  headerStyle: { backgroundColor: colors.card },
  headerTitleStyle: { color: colors.textPrimary },
} as const;

function ProductsNavigator() {
  return (
    <ProductsStack.Navigator screenOptions={headerOptions}>
      <ProductsStack.Screen name="ProductsList" component={ProductsListScreen} options={{ title: 'Produits' }} />
      <ProductsStack.Screen
        name="ProductForm"
        component={ProductFormScreen}
        options={({ route }) => ({ title: route.params?.product ? 'Modifier le produit' : 'Nouveau produit' })}
      />
    </ProductsStack.Navigator>
  );
}

function SalesNavigator() {
  return (
    <SalesStack.Navigator screenOptions={headerOptions}>
      <SalesStack.Screen name="SalesHistory" component={SalesHistoryScreen} options={{ title: 'Historique des ventes' }} />
      <SalesStack.Screen name="SaleDetail" component={SaleDetailScreen} options={{ title: 'Détail de la vente' }} />
    </SalesStack.Navigator>
  );
}

function ClientsNavigator() {
  return (
    <ClientsStack.Navigator screenOptions={headerOptions}>
      <ClientsStack.Screen name="ClientsList" component={ClientsListScreen} options={{ title: 'Clients' }} />
      <ClientsStack.Screen
        name="ClientForm"
        component={ClientFormScreen}
        options={({ route }) => ({ title: route.params?.client ? 'Modifier le client' : 'Nouveau client' })}
      />
    </ClientsStack.Navigator>
  );
}

const icons: Partial<Record<keyof MainTabParamList, string>> = {
  POS: '🧾',
  Kitchen: '👨‍🍳',
  Backoffice: '🏢',
  ProductsStack: '📦',
  SalesStack: '🕘',
  Orders: '🛵',
  Reports: '📊',
  ClientsStack: '👥',
  Settings: '⚙️',
};

function hasModule(modules: WorkspaceModule[], module: WorkspaceModule): boolean {
  return modules.includes(module);
}

export default function MainTabNavigator() {
  const workspace = useWorkspace();
  const { token } = useAuth();
  const { modules, posProfile, landingApp } = workspace;
  const showPos = hasModule(modules, 'pos.floor');
  const newOrders = useNewOrders(token, showPos);
  const initialRouteName: keyof MainTabParamList =
    landingApp === 'kitchen'
      ? 'Kitchen'
      : landingApp === 'backoffice'
        ? hasModule(modules, 'backoffice.dashboard')
          ? 'Backoffice'
          : 'Reports'
        : 'POS';

  return (
    <Tab.Navigator
      initialRouteName={initialRouteName}
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarIcon: () => <Text style={{ fontSize: 18 }}>{icons[route.name as keyof MainTabParamList]}</Text>,
      })}>
      {showPos ? (
        <Tab.Screen
          name="POS"
          component={posProfile === 'hospitality' ? HospitalityFloorScreen : POSScreen}
          options={{ title: posProfile === 'hospitality' ? 'Salle' : 'Caisse' }}
        />
      ) : null}
      {showPos ? (
        <Tab.Screen
          name="Orders"
          component={OrdersScreen}
          options={{ title: 'Commandes', tabBarBadge: newOrders || undefined }}
        />
      ) : null}
      {hasModule(modules, 'kitchen.display') ? (
        <Tab.Screen name="Kitchen" component={KitchenDisplayScreen} options={{ title: 'Cuisine' }} />
      ) : null}
      {hasModule(modules, 'backoffice.dashboard') ? (
        <Tab.Screen name="Backoffice" component={BackofficeHomeScreen} options={{ title: 'Admin' }} />
      ) : null}
      {hasModule(modules, 'catalog.products') ? (
        <Tab.Screen name="ProductsStack" component={ProductsNavigator} options={{ title: 'Produits' }} />
      ) : null}
      {hasModule(modules, 'sales.history') ? (
        <Tab.Screen name="SalesStack" component={SalesNavigator} options={{ title: 'Historique' }} />
      ) : null}
      {hasModule(modules, 'reports') ? (
        <Tab.Screen name="Reports" component={ReportsScreen} options={{ title: 'Rapports' }} />
      ) : null}
      {hasModule(modules, 'customers') ? (
        <Tab.Screen name="ClientsStack" component={ClientsNavigator} options={{ title: 'Clients' }} />
      ) : null}
      <Tab.Screen name="Settings" component={SettingsScreen} options={{ title: 'Réglages' }} />
    </Tab.Navigator>
  );
}
