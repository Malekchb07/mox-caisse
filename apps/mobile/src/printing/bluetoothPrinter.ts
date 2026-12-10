import { PermissionsAndroid, Platform } from 'react-native';
import type { BleManager, Characteristic, Device } from 'react-native-ble-plx';

import { toBase64 } from './escpos';

/**
 * Impression sur imprimante thermique Bluetooth Low Energy (BLE).
 *
 * La plupart des imprimantes 58/80 mm vendues en Tunisie sont « double mode »
 * (Bluetooth classique + BLE). Le BLE fonctionne sur Android et iOS ; les
 * imprimantes uniquement « Bluetooth classique » ne sont pas visibles sur iOS.
 */

export type DiscoveredPrinter = { id: string; name: string; rssi: number | null };

/** Services d'impression courants (Xprinter, Goojprt, MTP, Rongta, Sunmi…). */
const PREFERRED_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];

let manager: BleManager | null = null;
let connected: { device: Device; characteristic: Characteristic; chunkSize: number } | null = null;

async function getManager(): Promise<BleManager> {
  if (Platform.OS === 'web') {
    throw new Error('L’impression Bluetooth n’est pas disponible sur le web.');
  }
  if (!manager) {
    // Chargement protégé : le module natif n'existe que dans un build de
    // développement ou de production, pas dans Expo Go.
    let ble: typeof import('react-native-ble-plx');
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      ble = require('react-native-ble-plx') as typeof import('react-native-ble-plx');
      manager = new ble.BleManager();
    } catch {
      throw new Error('Module Bluetooth indisponible dans cette version de l’application.');
    }
  }
  return manager;
}

async function ensurePermissions(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const apiLevel = typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version);
  const permissions =
    apiLevel >= 31
      ? [
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        ]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(permissions);
  const denied = permissions.filter(
    (permission) => result[permission] !== PermissionsAndroid.RESULTS.GRANTED,
  );
  if (denied.length > 0) {
    throw new Error('Autorisez le Bluetooth dans les réglages du téléphone pour imprimer.');
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

async function ensurePoweredOn(ble: BleManager): Promise<void> {
  let state = await withTimeout(ble.state(), 5000, 'Le Bluetooth ne répond pas.');
  if (state === 'Unknown' || state === 'Resetting') {
    // Juste après le démarrage, Android annonce un état provisoire : on attend l'état réel.
    state = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        subscription.remove();
        resolve(state);
      }, 3000);
      const subscription = ble.onStateChange((next) => {
        if (next === 'Unknown' || next === 'Resetting') return;
        clearTimeout(timer);
        subscription.remove();
        resolve(next);
      }, true);
    });
  }
  if (state === 'PoweredOn') return;
  if (state === 'Unsupported') throw new Error('Cet appareil ne prend pas en charge le Bluetooth BLE.');
  if (state === 'Unauthorized') throw new Error('Le Bluetooth n’est pas autorisé pour l’application.');
  throw new Error('Activez le Bluetooth du téléphone puis réessayez.');
}

/** Recherche les imprimantes à proximité pendant `durationMs`. */
export async function scanPrinters(
  onFound: (printer: DiscoveredPrinter) => void,
  durationMs = 8000,
): Promise<void> {
  const ble = await getManager();
  await ensurePermissions();
  await ensurePoweredOn(ble);
  const seen = new Set<string>();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      ble.stopDeviceScan();
      resolve();
    }, durationMs);
    void ble.startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
      if (error) {
        clearTimeout(timer);
        ble.stopDeviceScan();
        reject(new Error(`Recherche Bluetooth impossible : ${error.message}`));
        return;
      }
      const name = device?.name ?? device?.localName;
      if (!device || !name || seen.has(device.id)) return;
      seen.add(device.id);
      onFound({ id: device.id, name, rssi: device.rssi });
    });
  });
}

export async function stopScan(): Promise<void> {
  manager?.stopDeviceScan();
}

async function findWritableCharacteristic(device: Device): Promise<Characteristic> {
  const services = await device.services();
  const ordered = [...services].sort((left, right) => {
    const leftIndex = PREFERRED_SERVICES.indexOf(left.uuid.toLowerCase());
    const rightIndex = PREFERRED_SERVICES.indexOf(right.uuid.toLowerCase());
    return (leftIndex < 0 ? 99 : leftIndex) - (rightIndex < 0 ? 99 : rightIndex);
  });
  for (const service of ordered) {
    const characteristics = await service.characteristics();
    const writable = characteristics.find(
      (characteristic) =>
        characteristic.isWritableWithoutResponse || characteristic.isWritableWithResponse,
    );
    if (writable) return writable;
  }
  throw new Error('Cet appareil n’expose aucun canal d’impression compatible.');
}

async function connect(printerId: string): Promise<NonNullable<typeof connected>> {
  if (connected && connected.device.id === printerId && (await connected.device.isConnected())) {
    return connected;
  }
  const ble = await getManager();
  await ensurePermissions();
  await ensurePoweredOn(ble);
  let device = await ble.connectToDevice(printerId, { timeout: 10000 });
  let chunkSize = 20;
  if (Platform.OS === 'android') {
    try {
      device = await device.requestMTU(185);
      chunkSize = Math.max(20, Math.min(180, (device.mtu ?? 23) - 3));
    } catch {
      chunkSize = 20;
    }
  } else {
    chunkSize = 100;
  }
  device = await device.discoverAllServicesAndCharacteristics();
  const characteristic = await findWritableCharacteristic(device);
  connected = { device, characteristic, chunkSize };
  device.onDisconnected(() => {
    if (connected?.device.id === printerId) connected = null;
  });
  return connected;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Envoie un flux ESC/POS à l'imprimante, par paquets compatibles BLE. */
export async function printBytes(printerId: string, data: Uint8Array): Promise<void> {
  let attempt = 0;
  for (;;) {
    try {
      const { characteristic, chunkSize } = await connect(printerId);
      const withResponse = !characteristic.isWritableWithoutResponse;
      for (let offset = 0; offset < data.length; offset += chunkSize) {
        const chunk = toBase64(data.subarray(offset, offset + chunkSize));
        if (withResponse) {
          await characteristic.writeWithResponse(chunk);
        } else {
          await characteristic.writeWithoutResponse(chunk);
          // Laisse au tampon de l'imprimante le temps de se vider.
          await wait(15);
        }
      }
      return;
    } catch (error) {
      connected = null;
      attempt += 1;
      if (attempt >= 2) {
        throw new Error(
          `Impression impossible : ${error instanceof Error ? error.message : 'imprimante injoignable'}. Vérifiez qu’elle est allumée et à proximité.`,
        );
      }
    }
  }
}

export async function disconnectPrinter(): Promise<void> {
  const current = connected;
  connected = null;
  if (current) await current.device.cancelConnection().catch(() => undefined);
}
