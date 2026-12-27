// Native trig can differ by an ulp across V8 versions. Feeding that tiny
// error back through body contacts eventually changes who eats a particle.
// Fold the angle to [-π/2, π/2] and use the same degree-17 polynomial in
// both runtimes. Rendering may still use native trig without affecting state.
const PI = Math.PI
const TAU = PI * 2
const HALF = PI / 2

export function sine(angle: number) {
  const a = angle - TAU * Math.round(angle / TAU)
  const x = a > HALF ? PI - a : a < -HALF ? -PI - a : a
  const q = x * x
  let p = 1 / 355687428096000
  p = q * p - 1 / 1307674368000
  p = q * p + 1 / 6227020800
  p = q * p - 1 / 39916800
  p = q * p + 1 / 362880
  p = q * p - 1 / 5040
  p = q * p + 1 / 120
  p = q * p - 1 / 6
  return x * (1 + q * p)
}

export const cosine = (angle: number) => sine(angle + HALF)

// Newborns often see their parent exactly astern. One ulp of native atan2
// error can turn +π into -π and reverse a neural signal. Reduce to the first
// octant, evaluate atan on [-tan(π/8), tan(π/8)] with fixed arithmetic, and
// choose the same side for the ambiguous half-turn in every runtime.
export function bearing(y: number, x: number, heading: number) {
  const ax = Math.abs(x), ay = Math.abs(y)
  const r = Math.min(ax, ay) / (Math.max(ax, ay) || 1)
  const fold = r > .41421356237309503
  const t = fold ? (r - 1) / (r + 1) : r
  const q = t * t
  let p = 1 / 39
  for (let n = 37; n > 0; n -= 2) p = 1 / n - q * p
  let a = (fold ? PI / 4 : 0) + t * p
  if (ay > ax) a = HALF - a
  if (x < 0) a = PI - a
  const delta = (y < 0 ? -a : a) - heading
  const wrapped = delta - TAU * Math.round(delta / TAU)
  return PI - Math.abs(wrapped) < 1e-12 ? PI : wrapped
}
