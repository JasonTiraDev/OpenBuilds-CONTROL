import test from 'node:test';
import assert from 'node:assert';
import { createJogGuard, HOLD_TIMEOUT } from '../src/jogGuard.js';

const later = (t, ms) => t.mock.timers.tick(ms);

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const calls = { stop: 0, cancel: 0, jogging: false };
  const guard = createJogGuard({
    stop: () => { calls.stop++; guard.canceled(); },
    cancel: () => { calls.cancel++; },
    isJogging: () => calls.jogging,
  }, Date.now);
  return { guard, calls };
}

test('a held button keeps the jog going, silence stops it once', t => {
  const { guard, calls } = setup(t);
  for (let i = 0; i < 50; i++) { guard.hold('a'); later(t, 100); }
  assert.equal(calls.stop, 0);
  later(t, HOLD_TIMEOUT);
  assert.equal(calls.stop, 1);
  later(t, 10000);
  assert.equal(calls.stop, 1);
});

test('a released button does not stop anything later', t => {
  const { guard, calls } = setup(t);
  guard.hold('a');
  guard.canceled();
  later(t, 10000);
  assert.equal(calls.stop, 0);
});

test('only the window that holds the button stops the jog when it goes away', t => {
  const { guard, calls } = setup(t);
  guard.hold('a');
  guard.lost('b');
  assert.equal(calls.stop, 0);
  guard.lost('a');
  assert.equal(calls.stop, 1);
  guard.lost('a');
  assert.equal(calls.stop, 1);
});

test('the cancel is repeated until the machine has stopped, but not for a new jog', t => {
  const { guard, calls } = setup(t);
  calls.jogging = true;
  guard.canceled();
  later(t, 300);
  later(t, 300);
  assert.equal(calls.cancel, 2);
  calls.jogging = false;
  later(t, 300);
  calls.jogging = true;
  later(t, 3000);
  assert.equal(calls.cancel, 2);
  guard.canceled();
  guard.sent('$J=G91 X1 F100\n');
  later(t, 3000);
  assert.equal(calls.cancel, 2);
});

test('a move that nobody here sent is recognized', t => {
  const { guard } = setup(t);
  guard.sent('$J=G91 X1 F100\n');
  assert.equal(guard.onState('Idle', false), false);
  assert.equal(guard.onState('Jog', false), false); // ours, just sent
  guard.onState('Idle', false);
  later(t, 5000);
  assert.equal(guard.onState('Run', true), false); // our job
  guard.onState('Idle', false);
  assert.equal(guard.onState('Jog', false), true);
  assert.equal(guard.onState('Jog', false), false); // still the same move
});
