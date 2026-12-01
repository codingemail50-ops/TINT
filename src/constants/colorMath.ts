// The one piece of maths behind light mode: turning a dark-theme colour into its light-theme partner. Plain functions
// (marked 'worklet' so animations, which run on another thread, can call them too). Tested in colorMath.test.ts.
//
// Light mode: whatever is black becomes white and the other way round. Only greys are turned over (black, white and every grey
// in between, with any see-through part kept): colours such as TINT's orange, green and red stay as they are.

/** A colour is "grey" when its red, green and blue are nearly the same. */
const GREY_SPREAD = 16;

/** The light-mode partner of a colour: greys are turned over, everything else (and anything unreadable) is returned as it was. */
export function invertNeutral(c: string): string {
  'worklet';
  if (typeof c !== 'string' || c.length === 0) return c;
  const first = c.charAt(0);
  if (first === '#') {
    let h = c.slice(1);
    if (h.length === 3 || h.length === 4) {
      let long = '';
      for (let i = 0; i < h.length; i++) long += h.charAt(i) + h.charAt(i);
      h = long;
    }
    if (h.length !== 6 && h.length !== 8) return c;
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return c;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 16) return c;
    const part = (n: number) => { const s = (255 - n).toString(16); return s.length === 1 ? '0' + s : s; };
    return '#' + part(r) + part(g) + part(b) + h.slice(6);
  }
  if (c.slice(0, 3) === 'rgb') {
    const open = c.indexOf('('), close = c.lastIndexOf(')');
    if (open < 0 || close < open) return c;
    const parts = c.slice(open + 1, close).split(',');
    if (parts.length < 3) return c;
    const r = parseFloat(parts[0]), g = parseFloat(parts[1]), b = parseFloat(parts[2]);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return c;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 16) return c;
    const alpha = parts.length > 3 ? ',' + parts[3].trim() : '';
    return (alpha ? 'rgba(' : 'rgb(') + Math.round(255 - r) + ',' + Math.round(255 - g) + ',' + Math.round(255 - b) + alpha + ')';
  }
  return c;
}
