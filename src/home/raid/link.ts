import mqtt, { type MqttClient } from 'mqtt';
import { DEFAULT_BROKERS } from '../../duel/net';
import { type Secret, seal, secretOf, unseal } from './secret';

export type Role = 'talo' | 'vieras';
interface Envelope {
  /** Lähettäjän tunnus ja viestin järjestysnumero. */
  i: string;
  q: number;
  m: object;
}

/**
 * Salattu yhteys kahden puhelimen välillä. Viesti lähtee samaan aikaan kaikkien välittäjien kautta, joten puhelimet
 * löytävät toisensa, vaikka jompikumpi ei pääsisi yhdelle välittäjälle. Myöhässä tulleet ja kahdesti tulleet pudotetaan.
 */
export class Link<In extends { t: string }, Out extends { t: string }> {
  private readonly id = Math.random().toString(36).slice(2, 10);
  private readonly clients: MqttClient[] = [];
  private local: BroadcastChannel | null = null;
  private secret: Secret | null = null;
  private seq = 0;
  private readonly seen = new Map<string, number>();
  private closed = false;
  onMessage: (m: In, from: string) => void = () => {};
  /** Viimeksi kuultu mikä tahansa viesti (performance.now). */
  heard = 0;

  constructor(
    readonly code: string,
    readonly role: Role,
    private readonly brokers = brokersOf(),
  ) {}

  /** Onko yhteys johonkin välittäjään auki. */
  get online(): boolean {
    return !!this.local || this.clients.some((c) => c.connected);
  }
  private topic(role: Role): string {
    return `kristalli/koti/1/${this.secret!.topic}/${role}`;
  }

  async open(): Promise<void> {
    this.secret = await secretOf(this.code);
    if (this.closed) return;
    const other = this.topic(this.role === 'talo' ? 'vieras' : 'talo');
    if (!this.brokers.length) {
      // Saman selaimen kaksi välilehteä: kokeiluun ja testeihin.
      this.local = new BroadcastChannel(this.secret.topic);
      this.local.onmessage = (e: MessageEvent<{ to: string; b: Uint8Array }>) => {
        if (e.data.to === other) void this.take(e.data.b);
      };
      return;
    }
    for (const url of this.brokers) {
      const c = mqtt.connect(url, { clientId: `koti-${this.id}-${Math.random().toString(36).slice(2, 6)}`, clean: true, connectTimeout: 8000, reconnectPeriod: 2500, keepalive: 30, queueQoSZero: false });
      c.on('connect', () => c.subscribe(other, { qos: 0 }));
      c.on('message', (_t, b) => void this.take(b));
      // Virheestä yritetään itse uudelleen; toinen välittäjä voi toimia sillä välin.
      c.on('error', () => {});
      this.clients.push(c);
    }
  }

  private async take(b: Uint8Array): Promise<void> {
    const e = (await unseal(this.secret!.key, b)) as Envelope | null;
    if (this.closed || !e || typeof e.q !== 'number' || e.i === this.id || e.q <= (this.seen.get(e.i) ?? 0)) return;
    this.seen.set(e.i, e.q);
    this.heard = performance.now();
    this.onMessage(e.m as In, e.i);
  }

  send(m: Out): void {
    if (!this.secret || this.closed) return;
    const to = this.topic(this.role);
    void seal(this.secret.key, { i: this.id, q: ++this.seq, m } satisfies Envelope).then((b) => {
      this.local?.postMessage({ to, b });
      for (const c of this.clients) if (c.connected) c.publish(to, b as Parameters<MqttClient['publish']>[1], { qos: 0 });
    });
  }

  close(bye?: Out): void {
    if (bye) this.send(bye);
    // Viimeinen viesti ehtii lähteä ennen sulkemista.
    setTimeout(() => {
      this.closed = true;
      this.local?.close();
      this.clients.forEach((c) => c.end());
    }, 250);
  }
}

/** ?valittaja=wss://… vaihtaa välittäjän, ?valittaja=tama pitää viestit samassa selaimessa. */
function brokersOf(): string[] {
  const q = new URLSearchParams(location.search).get('valittaja');
  return q === 'tama' ? [] : q ? q.split(',') : DEFAULT_BROKERS;
}
