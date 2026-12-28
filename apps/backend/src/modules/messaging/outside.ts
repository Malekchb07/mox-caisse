import { lookup } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, LookupFunction } from 'node:net';

/** Sur un PC installé, une passerelle SMS du réseau du magasin est permise. */
export const localServicesAllowed = () => process.env.ALLOW_LOCAL_SERVICES === '1';

const internal = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) {
  internal.addSubnet(address, prefix, 'ipv4');
}

/** Adresse que le serveur en ligne ne doit jamais joindre pour un client. */
function isInternal(address: string): boolean {
  if (localServicesAllowed()) return false;
  if (isIP(address) === 4) return internal.check(address, 'ipv4');
  // Seules les adresses IPv6 publiques (2000::/3) sont joignables.
  return !/^[23][0-9a-f]{3}:/i.test(address);
}

const refusal = () => new Error('Cette adresse désigne un réseau interne.');

/** Contrôle l'adresse réellement utilisée, après la résolution du nom. */
export const outsideLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 4);
    if (addresses.length === 0 || addresses.some((row) => isInternal(row.address))) {
      return callback(refusal(), '', 4);
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export function assertOutside(host: string): void {
  const address = host.replace(/^\[|\]$/g, '');
  if (isIP(address) && isInternal(address)) throw refusal();
}

/** Lecture, ou envoi si `post` est donné. Une redirection n'est jamais suivie. */
export function request(
  url: URL,
  timeoutMs: number,
  post?: { headers: Record<string, string>; body: string },
): Promise<{ status: number; body: string }> {
  assertOutside(url.hostname);
  if (url.protocol !== 'https:' && !localServicesAllowed()) {
    throw new Error('L’adresse doit commencer par https://.');
  }
  return new Promise((done, fail) => {
    const open = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const options = {
      lookup: outsideLookup,
      method: post ? 'POST' : 'GET',
      headers: post ? { ...post.headers, 'Content-Length': Buffer.byteLength(post.body) } : {},
    };
    const call = open(url, options, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        if (body.length < 4000) body += chunk;
      });
      response.on('end', () => done({ status: response.statusCode ?? 0, body }));
      response.on('error', fail);
    });
    // Durée totale : un serveur qui répond goutte à goutte ne bloque pas l'envoi.
    const timer = setTimeout(() => call.destroy(new Error('Pas de réponse à temps.')), timeoutMs);
    call.on('error', fail);
    call.on('close', () => clearTimeout(timer));
    call.end(post?.body);
  });
}
