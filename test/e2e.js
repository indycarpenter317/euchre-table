// End-to-end: 4 WebSocket clients play complete games against the real server.
'use strict';
process.env.PORT = 0; process.env.DATA_FILE = require('os').tmpdir() + '/euchre-test-' + process.pid + '.json';
const assert = require('assert');
const WebSocket = require('ws');
const { Game, effSuit, power } = require('../game');
const { server, rooms } = require('../server');

// ---- engine unit checks ----
assert.strictEqual(effSuit('JD', 'H'), 'H', 'left bower is trump');
assert(power('JH', 'H', 'H') > power('JD', 'H', 'H'), 'right > left');
assert(power('JD', 'H', 'S') > power('AH', 'H', 'S'), 'left > ace of trump');
assert(power('9H', 'H', 'S') > power('AS', 'H', 'S'), 'trump beats led ace');
assert.strictEqual(power('AC', 'H', 'S'), 0, 'off-suit cannot win');
{ // follow suit counts the left bower as trump, not its printed suit
  const g = new Game({ dealer: 3 }); g.phase = 'play'; g.trump = 'H'; g.turn = 1;
  g.trick = [{ seat: 0, card: 'AD' }]; g.hands[1] = ['JD', '9C', 'KD'];
  assert.deepStrictEqual(g.legalCards(1), ['KD'], 'JD is a heart here, must follow with KD');
  g.trick = [{ seat: 0, card: 'AH' }]; assert.deepStrictEqual(g.legalCards(1), ['JD'], 'must follow trump with left bower');
}
{ // scoring
  const mk = (alone, makerTricks) => { const g = new Game({ dealer: 0 }); g.maker = 1; g.alone = alone ? 1 : null; g.tricks = [5 - makerTricks, makerTricks]; g.scoreHand(); return g; };
  assert.deepStrictEqual(mk(false, 3).score, [0, 1]); assert.deepStrictEqual(mk(false, 5).score, [0, 2]);
  assert.deepStrictEqual(mk(true, 5).score, [0, 4]); assert.deepStrictEqual(mk(true, 4).score, [0, 1]);
  assert.deepStrictEqual(mk(false, 2).score, [2, 0], 'euchre = 2 to defenders');
}
{ // screw the dealer + redeal when off
  const g = new Game({ dealer: 0, stickDealer: true });
  for (let i = 0; i < 4; i++) assert.strictEqual(g.act(g.turn, { type: 'pass' }), null);
  assert.strictEqual(g.phase, 'bid2');
  for (let i = 0; i < 3; i++) g.act(g.turn, { type: 'pass' });
  assert.strictEqual(g.turn, 0); assert.match(g.act(0, { type: 'pass' }), /Screw/);
  const off = new Game({ dealer: 0 }); for (let i = 0; i < 8; i++) off.act(off.turn, { type: 'pass' });
  assert.strictEqual(off.dealer, 1, 'redeal passes the deal'); assert.strictEqual(off.phase, 'bid1');
}
console.log('engine unit checks: OK');

// ---- multiplayer ----
const port = () => server.address().port;
function client(name) {
  const ws = new WebSocket(`ws://127.0.0.1:${port()}`);
  const c = { name, ws, state: null, errors: [], waiters: [] };
  ws.on('message', d => {
    const m = JSON.parse(d);
    if (m.t === 'joined') { c.token = m.token; c.code = m.code; }
    if (m.t === 'state') c.state = m;
    if (m.t === 'error') c.errors.push(m.msg);
    c.waiters.splice(0).forEach(f => f(m));
    c.onState && m.t === 'state' && c.onState(m);
  });
  c.open = new Promise(r => ws.on('open', r));
  c.send = o => ws.send(JSON.stringify(o));
  c.next = () => new Promise(r => c.waiters.push(r));
  return c;
}
const settle = () => new Promise(r => setTimeout(r, 30));

let leaks = 0, statesChecked = 0;
function checkHidden(room, cl) {
  const st = cl.state; if (!st || !st.game) return;
  const g = room.game, seat = st.mySeat; statesChecked++;
  assert.deepStrictEqual([...st.game.myHand].sort(), [...g.hands[seat]].sort(), 'own hand matches server');
  const text = JSON.stringify(st);
  const publicCards = new Set([...(st.game.trick || []).map(t => t.card), ...((st.game.lastTrick || {}).cards || []).map(t => t.card), st.game.upcard, ...st.game.myHand]);
  for (let j = 0; j < 4; j++) if (j !== seat) for (const card of g.hands[j]) {
    if (publicCards.has(card)) continue; // e.g. upcard sitting in dealer's hand during discard is public knowledge
    if (new RegExp(`"${card}"`).test(text)) leaks++;
  }
  // kitty (buried cards) must never be shown except the upcard
  for (const k of g.kitty.slice(1)) if (new RegExp(`"${k}"`).test(text) && !publicCards.has(k)) leaks++;
}

(async () => {
  await new Promise(r => server.listening ? r() : server.on('listening', r));
  const names = ['Rob', 'Jim', 'Dave', 'Bill'];
  const cs = names.map(client); await Promise.all(cs.map(c => c.open));
  cs[0].send({ t: 'create', name: 'Rob', stickDealer: true }); await settle();
  const code = cs[0].code; assert(/^[A-Z]{4}$/.test(code), 'room code');
  for (let i = 1; i < 4; i++) { cs[i].send({ t: 'hello', code, name: names[i] }); await settle(); cs[i].send({ t: 'sit', seat: i, name: names[i] }); await settle(); }
  cs[1].send({ t: 'sit', seat: 0, name: 'x' }); await settle();
  assert.match(cs[1].errors.pop(), /taken/, 'cannot steal a taken seat');
  cs[1].send({ t: 'start' }); await settle(); // non-host start is fine only when full; host toggles setting
  const room = rooms.get(code);
  assert(room.game, 'game started'); assert.strictEqual(room.game.stickDealer, true);
  console.log(`table ${code} created, 4 seated, first dealer ${names[room.game.dealer]}`);

  // Cheating attempts are rejected by the server
  const g = room.game, notTurn = cs.find(c => c.state.mySeat !== g.turn);
  notTurn.send({ t: 'act', a: { type: 'pass' } }); await settle();
  assert.match(notTurn.errors.pop(), /not your turn/);

  let hands = 0, rngSeed = 7, reconnected = false, aloneSeen = false, euchres = 0, illegalTried = false;
  const rnd = () => { rngSeed = (rngSeed * 1103515245 + 12345) % 2147483648; return rngSeed / 2147483648; };
  let prevScore = [0, 0];
  for (let step = 0; step < 5000; step++) {
    const gm = room.game;
    for (const c of cs) checkHidden(room, c);
    if (gm.phase === 'gameover') break;
    if (gm.phase === 'handover') {
      hands++;
      const r = gm.handResult; const d = [gm.score[0] - prevScore[0], gm.score[1] - prevScore[1]];
      assert.strictEqual(d[r.team], r.points); assert.strictEqual(d[1 - r.team], 0);
      if (r.why.includes('euchred')) euchres++;
      // independent re-check of the scoring rule
      const mt = r.makerTeam, w = r.tricks[mt];
      const expect = w >= 3 ? (w === 5 ? (gm.alone != null ? 4 : 2) : 1) : 2;
      assert.strictEqual(r.points, expect, 'points rule');
      assert.strictEqual(r.tricks[0] + r.tricks[1], 5);
      prevScore = gm.score.slice();
      console.log(`hand ${hands}: trump ${gm.trump}, maker ${names[gm.maker]}${gm.alone != null ? ' ALONE' : ''}, tricks ${r.tricks}, ${r.why} +${r.points} -> score ${gm.score}`);
      cs[(hands) % 4].send({ t: 'act', a: { type: 'next' } }); await settle(); continue;
    }
    const seat = gm.turn, c = cs.find(x => x.state.mySeat === seat), v = c.state.game;
    // Mid-hand reconnect test: drop a player's socket and rejoin with the stored token.
    if (!reconnected && gm.phase === 'play' && hands === 1) {
      const hand = [...v.myHand]; c.ws.close(); await settle();
      assert.strictEqual(room.seats[seat].online, false, 'shows offline');
      const nc = client(c.name); await nc.open; nc.send({ t: 'hello', code, token: c.token }); await settle();
      assert.strictEqual(nc.state.mySeat, seat, 'same seat after reconnect');
      assert.deepStrictEqual(nc.state.game.myHand, hand, 'same hand after reconnect');
      assert.strictEqual(room.seats[seat].online, true);
      nc.token = c.token; cs[cs.indexOf(c)] = nc; reconnected = true;
      console.log(`reconnect: ${c.name} dropped and rejoined seat ${seat + 1} with the same ${hand.length} cards`);
      continue;
    }
    let a;
    if (gm.phase === 'bid1') a = rnd() < 0.3 ? { type: 'order', alone: rnd() < 0.15 } : { type: 'pass' };
    else if (gm.phase === 'bid2') { const s = 'SHDC'.split('').filter(x => x !== v.turnedDown); a = rnd() < 0.4 || (v.stickDealer && seat === v.dealer) ? { type: 'call', suit: s[Math.floor(rnd() * 3)], alone: rnd() < 0.1 } : { type: 'pass' }; }
    else if (gm.phase === 'discard') { assert.strictEqual(v.myHand.length, 6, 'dealer holds 6 after pickup'); a = { type: 'discard', card: v.myHand[0] }; }
    else if (gm.phase === 'play') {
      const illegal = v.myHand.filter(x => !v.legal.includes(x));
      if (illegal.length && !illegalTried) {
        c.send({ t: 'act', a: { type: 'play', card: illegal[0] } }); await settle();
        assert.match(c.errors.pop(), /follow suit/); illegalTried = true;
        console.log(`follow-suit enforced: ${c.name} tried ${illegal[0]} and was refused`);
      }
      a = { type: 'play', card: v.legal[Math.floor(rnd() * v.legal.length)] };
    }
    if (a.alone) aloneSeen = true;
    c.send({ t: 'act', a }); await settle();
    assert.strictEqual(c.errors.length, 0, 'unexpected error: ' + c.errors);
  }
  const gm = room.game;
  assert.strictEqual(gm.phase, 'gameover', 'game finished');
  assert(gm.score[gm.winner] >= 10);
  for (const c of cs) assert.strictEqual(c.state.game.phase, 'gameover');
  console.log(`GAME OVER after ${hands + 1} hands: team ${gm.winner + 1} wins ${gm.score}`);
  console.log(`states checked for hidden hands: ${statesChecked}, leaks: ${leaks}; euchres seen: ${euchres}; alone attempted: ${aloneSeen}`);
  assert.strictEqual(leaks, 0, 'no hidden cards leaked');
  console.log('ALL E2E CHECKS PASSED');
  process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
