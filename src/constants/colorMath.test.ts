// Run with: node --experimental-strip-types --test src/constants/colorMath.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invertNeutral } from './colorMath.ts';

test('black and white swap, greys turn over', () => {
  assert.equal(invertNeutral('#000000'), '#ffffff');
  assert.equal(invertNeutral('#FFFFFF'), '#000000');
  assert.equal(invertNeutral('#060608'), '#f9f9f7');
  assert.equal(invertNeutral('#1A1A1A'), '#e5e5e5');
  assert.equal(invertNeutral('#767676'), '#898989');
  assert.equal(invertNeutral('#fff'), '#000000');
  assert.equal(invertNeutral('#000'), '#ffffff');
});

test('an eight-digit colour keeps its see-through part', () => {
  assert.equal(invertNeutral('#000000cc'), '#ffffffcc');
  assert.equal(invertNeutral('#ffffff33'), '#00000033');
});

test('colours are left alone: orange, green, red, blue', () => {
  for (const c of ['#FF6A00', '#4BBC87', '#F87171', '#1877F2', '#FFA352', '#C84E00', '#ff0000']) assert.equal(invertNeutral(c), c);
});

test('rgb and rgba: greys turn over, alpha is kept, colours stay', () => {
  assert.equal(invertNeutral('rgba(255,255,255,0.08)'), 'rgba(0,0,0,0.08)');
  assert.equal(invertNeutral('rgba(0, 0, 0, 0.6)'), 'rgba(255,255,255,0.6)');
  assert.equal(invertNeutral('rgb(10,10,10)'), 'rgb(245,245,245)');
  assert.equal(invertNeutral('rgba(255,106,0,0.16)'), 'rgba(255,106,0,0.16)');
});

test('anything else comes back unchanged and never throws', () => {
  for (const c of ['transparent', 'white', 'hsl(350, 20%, 25%)', '', '#12', '#gggggg', 'rgba(1,2)', 'rgb(', '#12345']) assert.equal(invertNeutral(c), c);
  assert.equal(invertNeutral(undefined as unknown as string), undefined);
});

test('turning twice is the same colour again (for greys)', () => {
  for (const c of ['#0b0b0d', '#2f2f33', '#8d8d99', '#cfcfcf', '#000000', '#ffffff']) {
    const back = invertNeutral(invertNeutral(c));
    assert.equal(back.toLowerCase(), c.toLowerCase());
  }
});
