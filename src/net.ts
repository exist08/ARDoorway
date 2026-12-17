import Peer, { type DataConnection, type PeerOptions } from 'peerjs';

/** Everything the two phones ever say to each other. No pictures, only these. */
export type Msg =
  | { t: 'ready' }
  | { t: 'state'; phase: Phase; round: number; host: number; guest: number; ms: number; last?: 'host' | 'guest' }
  | { t: 'hit'; round: number; dmg: number }
  | { t: 'hp'; round: number; hp: number }
  | { t: 'again' }
  | { t: 'bye' } | { t: 'full' } | { t: 'ping' };
export type Phase = 'lobby' | 'countdown' | 'live' | 'over';

const PREFIX = 'doorway-duel-';
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), n => LETTERS[n % LETTERS.length]).join('');

// By default PeerJS's free public service introduces the phones; after that they talk directly.
// To use your own: VITE_PEER_HOST=... VITE_PEER_PORT=... VITE_PEER_PATH=... npm run build
const env = import.meta.env;
const options: PeerOptions = env.VITE_PEER_HOST
  ? { host: env.VITE_PEER_HOST, port: Number(env.VITE_PEER_PORT ?? 443), path: env.VITE_PEER_PATH ?? '/', secure: env.VITE_PEER_SECURE !== 'false' }
  : {};

const QUIET_MS = 4000;

/** A direct line between two phones that keeps trying to come back when it drops. */
export class Link {
  onMessage: (m: Msg) => void = () => {};
  onUp: () => void = () => {};
  onDown: () => void = () => {};
  onFail: (why: string) => void = () => {};
  up = false;

  private peer?: Peer;
  private conn?: DataConnection;
  private me = token();
  private friend?: string;
  private code = '';
  private hosting = false;
  private closed = false;
  private heard = 0;
  private lastTry = 0;
  private timer = 0;

  host(): Promise<string> {
    this.hosting = true;
    return new Promise((done, fail) => {
      const open = (tries: number) => {
        this.code = token();
        const p = this.peer = new Peer(PREFIX + this.code, options);
        p.on('open', () => { this.watch(); done(this.code); });
        p.on('connection', c => this.adopt(c));
        p.on('disconnected', () => { if (!this.closed) setTimeout(() => { if (!p.destroyed && p.disconnected) p.reconnect(); }, 1200); });
        p.on('error', (e: any) => {
          if (e.type === 'unavailable-id' && tries) { p.destroy(); open(tries - 1); }
          else if (!this.watching) fail(new Error('Could not reach the matchmaking service. Check your internet connection and try again.'));
        });
      };
      open(3);
    });
  }

  join(code: string) { this.code = code; this.watch(); this.dial(); }

  private get watching() { return !!this.timer; }

  private dial() {
    this.lastTry = performance.now();
    const connect = () => this.adopt(this.peer!.connect(PREFIX + this.code, { reliable: true, serialization: 'json', metadata: { from: this.me } }));
    if (this.peer && !this.peer.destroyed && this.peer.open) return connect();
    this.peer?.destroy();
    const p = this.peer = new Peer(options);
    p.on('open', connect);
    p.on('error', (e: any) => {
      if (e.type === 'peer-unavailable' && !this.friend) { this.close(); this.onFail('That match isn’t open any more. Ask the other player for a new link.'); }
    });
  }

  private adopt(c: DataConnection) {
    if (this.hosting) {
      const from = c.metadata?.from;
      if (this.friend && from !== this.friend) { c.on('open', () => { c.send({ t: 'full' }); setTimeout(() => c.close(), 400); }); return; }
      this.friend = from;
    }
    const old = this.conn; this.conn = c; if (old && old !== c) old.close();
    c.on('open', () => { if (this.conn !== c) return; if (!this.hosting) this.friend = 'host'; this.heard = performance.now(); this.up = true; this.onUp(); });
    c.on('data', d => {
      if (this.conn !== c) return;
      this.heard = performance.now();
      const m = d as Msg;
      // it only went quiet for a moment (a locked screen, another app): carry on without redialling
      if (!this.up && m.t !== 'full' && m.t !== 'bye') { this.up = true; this.onUp(); }
      if (m.t === 'ping') return;
      if (m.t === 'full') { this.close(); this.onFail('That match already has two players.'); return; }
      this.onMessage(m);
    });
    c.on('close', () => { if (this.conn === c) this.drop(); });
  }

  private drop() { if (!this.up) return; this.up = false; this.onDown(); }

  private watch() {
    if (this.timer) return;
    this.timer = window.setInterval(() => {
      const now = performance.now();
      if (this.up) { this.send({ t: 'ping' }); if (now - this.heard > QUIET_MS) this.drop(); }
      else if (!this.hosting && now - this.lastTry > 5000) this.dial();
    }, 800);
  }

  send(m: Msg) { if (this.conn?.open) this.conn.send(m); }

  close() {
    this.closed = true; clearInterval(this.timer); this.timer = 0;
    this.send({ t: 'bye' }); const p = this.peer; setTimeout(() => p?.destroy(), 150);
    this.up = false; this.conn = undefined;
  }
}
