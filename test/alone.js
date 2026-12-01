'use strict';
const assert = require('assert'); const { Game, partner } = require('../game');
let checked = 0;
for (let t = 0; t < 300; t++) {
  const g = new Game({ dealer: t % 4 });
  const caller = t % 2 ? (g.dealer + 1) % 4 : (g.dealer + 3) % 4; // sometimes dealer's partner
  while (g.turn !== caller) g.act(g.turn, { type: 'pass' });
  assert.strictEqual(g.act(caller, { type: 'order', alone: true }), null);
  if (partner(caller) === g.dealer) assert.strictEqual(g.phase, 'play', 'dealer sits out, no pickup');
  else { assert.strictEqual(g.phase, 'discard'); g.act(g.dealer, { type: 'discard', card: g.hands[g.dealer][0] }); }
  const out = partner(caller);
  while (g.phase === 'play') {
    assert.notStrictEqual(g.turn, out, 'partner never plays');
    const s = g.turn; assert.strictEqual(g.act(s, { type: 'play', card: g.legalCards(s)[0] }), null);
    if (g.lastTrick) assert.strictEqual(g.lastTrick.cards.length, 3);
  }
  assert.strictEqual(g.hands[out].length, 5, 'sitting-out partner keeps cards');
  const w = g.handResult.tricks[caller % 2];
  assert.strictEqual(g.handResult.points, w === 5 ? 4 : w >= 3 ? 1 : 2); checked++;
}
console.log(`going-alone hands checked: ${checked} OK`);
