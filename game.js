// Server-authoritative euchre engine. Seats 0..3; team = seat % 2 (0&2 vs 1&3).
'use strict';
const SUITS = ['S', 'H', 'D', 'C'];
const RANKS = ['9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_NAME = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
const SAME_COLOR = { S: 'C', C: 'S', H: 'D', D: 'H' };
const RANK_VAL = { '9': 9, '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14 };

const rankOf = c => c.slice(0, -1);
const suitOf = c => c.slice(-1);
const team = s => s % 2;
const partner = s => (s + 2) % 4;

function isLeft(c, trump) { return rankOf(c) === 'J' && suitOf(c) === SAME_COLOR[trump]; }
function effSuit(c, trump) { return isLeft(c, trump) ? trump : suitOf(c); }
function power(c, trump, led) {
  if (rankOf(c) === 'J' && suitOf(c) === trump) return 200;
  if (isLeft(c, trump)) return 199;
  if (effSuit(c, trump) === trump) return 100 + RANK_VAL[rankOf(c)];
  if (effSuit(c, trump) === led) return RANK_VAL[rankOf(c)];
  return 0;
}
function newDeck() { const d = []; for (const s of SUITS) for (const r of RANKS) d.push(r + s); return d; }
function shuffle(a, rng = Math.random) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

class Game {
  constructor(opts = {}) {
    this.stickDealer = !!opts.stickDealer;
    this.target = opts.target || 10;
    this.rng = opts.rng || Math.random;
    this.score = [0, 0];
    this.dealer = opts.dealer != null ? opts.dealer : Math.floor(this.rng() * 4);
    this.handNo = 0;
    this.log = [];
    this.deal();
  }
  n(s) { return (this.names && this.names[s]) || `Seat ${s + 1}`; }
  msg(t) { this.log.push(t); if (this.log.length > 30) this.log.shift(); }
  sittingOut() { return this.alone != null ? partner(this.alone) : null; }
  nextActive(s) { let n = (s + 1) % 4; if (n === this.sittingOut()) n = (n + 1) % 4; return n; }

  deal() {
    const d = shuffle(newDeck(), this.rng);
    this.hands = [[], [], [], []];
    for (let i = 0; i < 20; i++) this.hands[(this.dealer + 1 + i) % 4].push(d[i]);
    this.kitty = d.slice(20);
    this.upcard = this.kitty[0];
    this.turnedDown = null;
    this.trump = null; this.maker = null; this.alone = null;
    this.trick = []; this.leader = null; this.lastTrick = null;
    this.tricks = [0, 0];
    this.handResult = null;
    this.phase = 'bid1';
    this.turn = (this.dealer + 1) % 4;
    this.bidPasses = 0;
    this.handNo++;
  }

  // Returns error string or null.
  act(seat, a) {
    if (this.phase === 'gameover') return 'Game is over.';
    if (a.type === 'next') {
      if (this.phase !== 'handover') return 'Not time for the next hand.';
      this.dealer = (this.dealer + 1) % 4; this.deal(); return null;
    }
    if (seat !== this.turn) return "It's not your turn.";
    switch (this.phase) {
      case 'bid1': return this.bid1(seat, a);
      case 'bid2': return this.bid2(seat, a);
      case 'discard': return this.discard(seat, a);
      case 'play': return this.play(seat, a);
    }
    return 'Not now.';
  }

  bid1(seat, a) {
    if (a.type === 'pass') {
      this.msg(`${this.n(seat)} passed`);
      this.bidPasses++;
      if (this.bidPasses === 4) {
        this.turnedDown = suitOf(this.upcard);
        this.phase = 'bid2'; this.bidPasses = 0; this.turn = (this.dealer + 1) % 4;
      } else this.turn = (seat + 1) % 4;
      return null;
    }
    if (a.type !== 'order') return 'Choose order up or pass.';
    this.trump = suitOf(this.upcard); this.maker = seat; this.alone = a.alone ? seat : null;
    this.msg(`${this.n(seat)} ordered up ${SUIT_NAME[this.trump]}${a.alone ? ' and is going alone' : ''}`);
    if (this.alone != null && partner(seat) === this.dealer) {
      // Dealer sits out; nobody picks up the card.
      this.startPlay(); return null;
    }
    this.hands[this.dealer].push(this.upcard);
    this.phase = 'discard'; this.turn = this.dealer;
    return null;
  }

  bid2(seat, a) {
    if (a.type === 'pass') {
      if (this.stickDealer && seat === this.dealer) return 'Screw the dealer: you must name trump.';
      this.msg(`${this.n(seat)} passed`);
      this.bidPasses++;
      if (this.bidPasses === 4) {
        this.msg('Everyone passed. Redealing.');
        this.dealer = (this.dealer + 1) % 4; this.deal();
      } else this.turn = (seat + 1) % 4;
      return null;
    }
    if (a.type !== 'call') return 'Choose a suit or pass.';
    if (!SUITS.includes(a.suit)) return 'Bad suit.';
    if (a.suit === this.turnedDown) return 'That suit was turned down.';
    this.trump = a.suit; this.maker = seat; this.alone = a.alone ? seat : null;
    this.msg(`${this.n(seat)} called ${SUIT_NAME[a.suit]}${a.alone ? ' and is going alone' : ''}`);
    this.startPlay();
    return null;
  }

  discard(seat, a) {
    if (a.type !== 'discard') return 'Pick a card to discard.';
    const h = this.hands[seat]; const i = h.indexOf(a.card);
    if (i < 0) return "You don't have that card.";
    h.splice(i, 1);
    this.startPlay();
    return null;
  }

  startPlay() {
    this.phase = 'play'; this.trick = [];
    this.leader = this.nextActive(this.dealer);
    this.turn = this.leader;
  }

  legalCards(seat) {
    const h = this.hands[seat];
    if (this.phase !== 'play' || seat !== this.turn) return [];
    if (this.trick.length === 0) return h.slice();
    const led = effSuit(this.trick[0].card, this.trump);
    const follow = h.filter(c => effSuit(c, this.trump) === led);
    return follow.length ? follow : h.slice();
  }

  play(seat, a) {
    if (a.type !== 'play') return 'Play a card.';
    if (!this.hands[seat].includes(a.card)) return "You don't have that card.";
    if (!this.legalCards(seat).includes(a.card)) return 'You must follow suit.';
    this.hands[seat].splice(this.hands[seat].indexOf(a.card), 1);
    this.trick.push({ seat, card: a.card });
    const need = this.alone != null ? 3 : 4;
    if (this.trick.length < need) { this.turn = this.nextActive(seat); return null; }
    const led = effSuit(this.trick[0].card, this.trump);
    let best = this.trick[0];
    for (const t of this.trick) if (power(t.card, this.trump, led) > power(best.card, this.trump, led)) best = t;
    this.tricks[team(best.seat)]++;
    this.lastTrick = { cards: this.trick, winner: best.seat };
    this.trick = [];
    if (this.tricks[0] + this.tricks[1] === 5) { this.scoreHand(); return null; }
    this.leader = best.seat; this.turn = best.seat;
    return null;
  }

  scoreHand() {
    const mt = team(this.maker), won = this.tricks[mt];
    let pts, to, why;
    if (won >= 3) {
      to = mt;
      if (won === 5) { pts = this.alone != null ? 4 : 2; why = this.alone != null ? 'took all 5 alone' : 'took all 5 (march)'; }
      else { pts = 1; why = `made it with ${won} tricks`; }
    } else { to = 1 - mt; pts = 2; why = 'euchred the makers'; }
    this.score[to] += pts;
    this.handResult = { team: to, points: pts, why, makerTeam: mt, tricks: this.tricks.slice() };
    this.msg(`Team ${to + 1} ${why}: +${pts}`);
    this.turn = null;
    if (this.score[to] >= this.target) { this.phase = 'gameover'; this.winner = to; }
    else this.phase = 'handover';
  }

  // What a given seat is allowed to see.
  view(seat) {
    return {
      phase: this.phase, dealer: this.dealer, turn: this.turn, score: this.score, target: this.target,
      stickDealer: this.stickDealer,
      upcard: (this.phase === 'bid1' || (this.phase === 'discard')) ? this.upcard : null,
      turnedDown: this.turnedDown, trump: this.trump, maker: this.maker, alone: this.alone,
      sittingOut: this.sittingOut(), trick: this.trick, lastTrick: this.lastTrick, tricks: this.tricks,
      handResult: this.handResult, winner: this.winner, handNo: this.handNo,
      handCounts: this.hands.map(h => h.length),
      myHand: seat != null ? this.hands[seat].slice() : [],
      legal: seat != null ? this.legalCards(seat) : [],
    };
  }

  toJSON() { const o = Object.assign({}, this); delete o.rng; return o; }
  static fromJSON(o) { const g = Object.create(Game.prototype); Object.assign(g, o); g.rng = Math.random; return g; }
}

module.exports = { Game, effSuit, power, SUITS, newDeck, team, partner };
