import mqtt, { type MqttClient } from 'mqtt';

/** Julkiset MQTT-välittäjät WebSocketin yli. Ensimmäinen toimiva valitaan. */
export const DEFAULT_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
];

export type NetMessage = { type: string; from: string; [k: string]: unknown };

/**
 * Pelin viestiyhteys: kaikki saman pelikoodin pelaajat julkaisevat ja tilaavat aiheen
 * kristalli/<kanava>/<KOODI>/#. Viestit ovat JSONia; omat viestit suodatetaan pois.
 */
export class DuelNet {
  private client: MqttClient | null = null;
  brokerUrl = '';
  connected = false;
  onMessage: (m: NetMessage) => void = () => {};
  onStatus: (s: string) => void = () => {};

  constructor(
    readonly code: string,
    readonly myId: string,
    private readonly brokers = DEFAULT_BROKERS,
    /** Pelin oma aihe, jotta eri moninpelit eivät sekoitu samalla koodilla. */
    private readonly channel = 'duel/v1',
  ) {}

  private get base(): string {
    return `kristalli/${this.channel}/${this.code}`;
  }

  async connect(): Promise<void> {
    for (const url of this.brokers) {
      this.onStatus(`Yhdistetään: ${new URL(url).hostname}…`);
      const ok = await this.tryBroker(url);
      if (ok) return;
    }
    this.onStatus('Yhteys ei onnistunut. Yritetään uudelleen…');
    setTimeout(() => void this.connect(), 5000);
  }

  private tryBroker(url: string): Promise<boolean> {
    return new Promise((resolve) => {
      const client = mqtt.connect(url, {
        clientId: `krist-${this.myId}-${Math.random().toString(36).slice(2, 6)}`,
        clean: true,
        connectTimeout: 6000,
        reconnectPeriod: 3000,
        keepalive: 30,
      });
      const timer = setTimeout(() => {
        client.end(true);
        resolve(false);
      }, 7000);
      client.once('connect', () => {
        clearTimeout(timer);
        this.client = client;
        this.brokerUrl = url;
        this.connected = true;
        client.subscribe(`${this.base}/#`, { qos: 0 });
        this.onStatus(`Yhdistetty (${new URL(url).hostname})`);
        resolve(true);
      });
      client.on('reconnect', () => {
        if (this.client === client) this.onStatus('Yhteys katkesi, yhdistetään uudelleen…');
      });
      client.on('connect', () => {
        if (this.client === client) {
          this.connected = true;
          this.onStatus(`Yhdistetty (${new URL(url).hostname})`);
        }
      });
      client.on('close', () => {
        if (this.client === client) this.connected = false;
      });
      client.on('message', (_topic, payload) => {
        try {
          const m = JSON.parse(new TextDecoder().decode(payload)) as NetMessage;
          if (m && typeof m.type === 'string' && m.from !== this.myId) this.onMessage(m);
        } catch {
          /* rikkinäinen viesti ohitetaan */
        }
      });
    });
  }

  send(type: string, data: Record<string, unknown>): void {
    if (!this.client || !this.connected) return;
    const msg = { ...data, type, from: this.myId };
    this.client.publish(`${this.base}/${type}/${this.myId}`, JSON.stringify(msg), { qos: 0 });
  }

  close(): void {
    this.send('leave', {});
    this.client?.end();
    this.client = null;
    this.connected = false;
  }
}
