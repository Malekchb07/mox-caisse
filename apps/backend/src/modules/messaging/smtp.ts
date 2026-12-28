import { randomUUID } from 'node:crypto';
import { connect as netConnect, Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

import { assertOutside, localServicesAllowed, outsideLookup } from './outside';

export type Mail = {
  host: string;
  port: number;
  user: string | null;
  password: string | null;
  from: { email: string; name: string };
  to: string;
  subject: string;
  text: string;
};

/** Refus définitif du serveur : recommencer ne changerait rien. */
export class MailRefused extends Error {}

const TIMEOUT_MS = 20_000;
const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64');
/** Un mot encodé tient en 75 caractères. */
const header = (value: string) => {
  const words: string[] = [];
  let word = '';
  for (const letter of value.replace(/[\r\n]+/g, ' ')) {
    if (Buffer.byteLength(word + letter) > 42) {
      words.push(word);
      word = '';
    }
    word += letter;
  }
  return [...words, word].map((part) => `=?UTF-8?B?${b64(part)}?=`).join('\r\n ');
};
const address = (value: string) => {
  if (/[\s<>]/.test(value)) throw new MailRefused(`Adresse e-mail invalide : ${value}`);
  return value;
};

export function composeMail(mail: Mail): string {
  const domain = mail.from.email.split('@')[1] ?? 'localhost';
  return [
    `From: ${header(mail.from.name)} <${address(mail.from.email)}>`,
    `To: <${address(mail.to)}>`,
    `Subject: ${header(mail.subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...(b64(mail.text).match(/.{1,76}/g) ?? []),
  ].join('\r\n');
}

/** Lit les réponses d'un serveur SMTP, ligne par ligne. */
class Conversation {
  private buffer = '';
  private waiting: { done: (reply: string) => void; fail: (error: Error) => void } | null = null;
  private failure: Error | null = null;

  constructor(readonly socket: Socket) {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      if (this.buffer.length > 65_536) socket.destroy(new Error('Réponse trop longue.'));
      this.deliver();
    });
    const stop = (error: Error) => {
      this.failure ??= error;
      this.waiting?.fail(this.failure);
      this.waiting = null;
    };
    socket.on('error', stop);
    socket.on('close', () => stop(new Error('Le serveur de messagerie a coupé la connexion.')));
  }

  async expect(code: string): Promise<string> {
    const reply = await new Promise<string>((done, fail) => {
      if (this.failure) return fail(this.failure);
      this.waiting = { done, fail };
      this.deliver();
    });
    if (reply.startsWith(code)) return reply;
    const message = `Le serveur de messagerie a répondu : ${reply.replace(/\s+/g, ' ').trim().slice(0, 200)}`;
    throw reply.startsWith('5') ? new MailRefused(message) : new Error(message);
  }

  send(line: string, code: string): Promise<string> {
    this.socket.write(`${line}\r\n`);
    return this.expect(code);
  }

  private deliver(): void {
    if (!this.waiting) return;
    // La dernière ligne d'une réponse a une espace après son code.
    const match = /^(?:\d{3}-.*\r?\n)*\d{3}(?: .*)?\r?\n/.exec(this.buffer);
    if (!match) return;
    this.buffer = this.buffer.slice(match[0].length);
    const { done } = this.waiting;
    this.waiting = null;
    done(match[0]);
  }
}

export async function sendMail(mail: Mail): Promise<void> {
  const body = composeMail(mail);
  assertOutside(mail.host);
  const direct = mail.port === 465;
  const target = { host: mail.host, port: mail.port, lookup: outsideLookup };
  let socket: Socket = direct ? tlsConnect({ ...target, servername: mail.host }) : netConnect(target);
  const timer = setTimeout(
    () => socket.destroy(new Error('Le serveur de messagerie ne répond pas.')),
    TIMEOUT_MS,
  );
  try {
    let talk = new Conversation(socket);
    await talk.expect('220');
    let abilities = await talk.send('EHLO caisse', '250');
    if (!direct) {
      if (/STARTTLS/i.test(abilities)) {
        await talk.send('STARTTLS', '220');
        socket.removeAllListeners('data');
        socket = tlsConnect({ socket, servername: mail.host });
        talk = new Conversation(socket);
        abilities = await talk.send('EHLO caisse', '250');
      } else if (!localServicesAllowed()) {
        throw new MailRefused('Ce serveur de messagerie ne propose pas de connexion chiffrée.');
      }
    }
    if (mail.user && mail.password) {
      if (/AUTH[ =].*PLAIN/i.test(abilities)) {
        await talk.send(`AUTH PLAIN ${b64(`\0${mail.user}\0${mail.password}`)}`, '235');
      } else {
        await talk.send('AUTH LOGIN', '334');
        await talk.send(b64(mail.user), '334');
        await talk.send(b64(mail.password), '235');
      }
    }
    await talk.send(`MAIL FROM:<${address(mail.from.email)}>`, '250');
    await talk.send(`RCPT TO:<${address(mail.to)}>`, '25');
    await talk.send('DATA', '354');
    // Le corps est en base64 : aucune ligne ne peut commencer par un point.
    await talk.send(`${body}\r\n.`, '250');
    socket.write('QUIT\r\n');
  } finally {
    clearTimeout(timer);
    socket.end();
    setTimeout(() => socket.destroy(), 1000).unref();
  }
}
