import { GAME } from './config';
import type { Link, Msg, Phase } from './net';

export type Side = 'host' | 'guest';

/**
 * The rules. The phone that made the match keeps the score and the clock;
 * each phone keeps its own health, so nobody can be shot twice by a late message.
 */
export class Match {
  phase: Phase = 'lobby';
  round = 0;
  score = { host: 0, guest: 0 };
  hp = GAME.health;
  /** Who won the round that just ended. */
  last?: Side;
  /** When the current countdown reaches zero (performance.now time). */
  endsAt = 0;
  friendReady = false;
  paused = false;

  onChange: () => void = () => {};
  onHurt: (hp: number, dmg: number) => void = () => {};
  onFriendHp: (hp: number) => void = () => {};
  onLeft: () => void = () => {};

  private timer = 0;
  constructor(readonly side: Side, private link: Link) {
    link.onMessage = m => this.hear(m);
    link.onUp = () => { this.paused = false; if (this.ready) link.send({ t: 'ready' }); if (side === 'host' && this.phase !== 'lobby') this.resume(); this.onChange(); };
    link.onDown = () => { this.paused = true; clearTimeout(this.timer); this.onChange(); };
  }

  ready = false;
  setReady() { this.ready = true; this.link.send({ t: 'ready' }); this.onChange(); }
  get other(): Side { return this.side === 'host' ? 'guest' : 'host'; }
  get mine() { return this.score[this.side]; }
  get theirs() { return this.score[this.other]; }

  /** Host only. */
  begin() { this.score = { host: 0, guest: 0 }; this.round = 1; this.last = undefined; this.countdown(GAME.firstCountdown); }
  /** Either side, after a match is over. */
  again() { if (this.side === 'host') this.begin(); else this.link.send({ t: 'again' }); }
  leave() { clearTimeout(this.timer); this.link.close(); }

  hitFriend(dmg: number) { if (this.phase === 'live' && !this.paused) this.link.send({ t: 'hit', round: this.round, dmg }); }

  private resume() { if (this.phase === 'over') this.tell(0); else this.countdown(GAME.nextCountdown); }

  private countdown(seconds: number) {
    this.set('countdown', seconds * 1000);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.set('live', 0), seconds * 1000);
  }

  private set(phase: Phase, ms: number) { this.apply(phase, ms); this.tell(ms); this.onChange(); }
  private tell(ms: number) { this.link.send({ t: 'state', phase: this.phase, round: this.round, host: this.score.host, guest: this.score.guest, ms, last: this.last }); }
  private apply(phase: Phase, ms: number) { if (phase === 'live' || phase === 'countdown') this.hp = GAME.health; this.phase = phase; this.endsAt = performance.now() + ms; }

  /** Host only: someone's health reached zero. */
  private down(loser: Side, round: number) {
    if (this.phase !== 'live' || round !== this.round) return;
    const winner: Side = loser === 'host' ? 'guest' : 'host';
    this.score[winner]++; this.last = winner;
    if (this.score[winner] >= GAME.winsNeeded) this.set('over', 0);
    else { this.round++; this.countdown(GAME.nextCountdown); }
  }

  private hear(m: Msg) {
    switch (m.t) {
      case 'ready': this.friendReady = true; this.onChange(); break;
      case 'state':
        if (this.side === 'host') break;
        this.round = m.round; this.score = { host: m.host, guest: m.guest }; this.last = m.last;
        this.apply(m.phase, m.ms); this.onChange(); break;
      case 'hit':
        if (this.phase !== 'live' || m.round !== this.round || this.hp <= 0) break;
        this.hp = Math.max(0, this.hp - Math.min(m.dmg, GAME.headDamage));
        this.link.send({ t: 'hp', round: this.round, hp: this.hp });
        this.onHurt(this.hp, m.dmg);
        if (this.hp === 0 && this.side === 'host') this.down('host', this.round);
        break;
      case 'hp':
        if (m.round !== this.round) break;
        this.onFriendHp(m.hp);
        if (m.hp === 0 && this.side === 'host') this.down('guest', m.round);
        break;
      case 'again': if (this.side === 'host' && this.phase === 'over') this.begin(); break;
      case 'bye': this.onLeft(); break;
    }
  }
}
