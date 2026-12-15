type Point = { x: number; y: number };
type Connection = { a: number; b: number; count: number };
type Body = Point & { id: number; vx: number; vy: number; fx: number; fy: number };

function sample(id: number, salt: number) {
  let n = Math.imul(id ^ salt, 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 0x100000000;
}

export function forceNetwork(ids: number[], connections: Connection[]) {
  // A deterministic force layout, independent of viewport, API ordering and zoom.
  const nodes: Body[] = [...ids].sort((a, b) => a - b).map((id) => ({
    id, x: (sample(id, 0x157457) - .5) * 420, y: (sample(id, 0xa33a2a) - .5) * 360,
    vx: 0, vy: 0, fx: 0, fy: 0,
  }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const links = connections.map(({ a, b, count }) => ({
    a: byId.get(Math.min(a, b)), b: byId.get(Math.max(a, b)), count,
  })).sort((a, b) => (a.a?.id ?? 0) - (b.a?.id ?? 0) || (a.b?.id ?? 0) - (b.b?.id ?? 0));
  const small = nodes.length <= 100 && links.length <= 500;
  const iterations = small ? 100 : Math.min(56, Math.max(12, Math.floor(24000 / (links.length + nodes.length))));
  const stride = small ? 1 : Math.max(1, Math.ceil(nodes.length / 48));

  for (let step = 0; step < iterations; step++) {
    for (const node of nodes) {
      node.fx = -.014 * node.x;
      node.fy = -.014 * node.y;
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]!;
      for (let j = i + 1 + (step + i) % stride; j < nodes.length; j += stride) {
        const b = nodes[j]!;
        const dx = b.x - a.x || .01, dy = b.y - a.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const force = (Math.min(18, 34000 / (distance * distance + 80))
          + Math.max(0, 58 - distance) * .16) / distance;
        a.fx -= dx * force; a.fy -= dy * force;
        b.fx += dx * force; b.fy += dy * force;
      }
    }
    for (const { a, b, count } of links) {
      if (!a || !b || a === b) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const strength = Math.min(3, Math.sqrt(count));
      const force = (.025 * strength) * (distance - (128 - 10 * strength)) / distance;
      a.fx += dx * force; a.fy += dy * force;
      b.fx -= dx * force; b.fy -= dy * force;
    }
    const cool = .25 + .75 * (1 - step / iterations);
    for (const node of nodes) {
      node.vx = Math.min(20, Math.max(-20, (node.vx + node.fx) * .72));
      node.vy = Math.min(20, Math.max(-20, (node.vy + node.fy) * .72));
      node.x += node.vx * cool;
      node.y += node.vy * cool;
    }
  }
  return new Map<number, Point>(nodes.map(({ id, x, y }) => [id, { x, y }]));
}

export function fitNetwork(points: ReadonlyMap<number, Point>, width: number, height: number) {
  const entries = [...points.entries()];
  if (!entries.length) return new Map<number, Point>();
  const xs = entries.map(([, point]) => point.x), ys = entries.map(([, point]) => point.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  const px = Math.min(width / 2, 45), py = Math.min(height / 2, 49);
  const fitted = entries.map(([id, point]) => ({
    id,
    x: right - left < 1 ? width / 2 : px + (point.x - left) / (right - left) * (width - 2 * px),
    y: bottom - top < 1 ? height / 2 : py + (point.y - top) / (bottom - top) * (height - 2 * py),
  }));

  // A small graph should not trade reachable nodes for topology on a phone.
  // Preserve the force ordering except where fitted 44px targets collide.
  if (fitted.length <= 15) for (let step = 0; step < 24; step++) {
    let changed = false;
    for (let i = 0; i < fitted.length; i++) for (let j = i + 1; j < fitted.length; j++) {
      const a = fitted[i]!, b = fitted[j]!;
      const dx = b.x - a.x, dy = b.y - a.y;
      const sx = 45 - Math.abs(dx), sy = 45 - Math.abs(dy);
      if (sx <= 0 || sy <= 0) continue;
      changed = true;
      if (sx < sy) {
        const shift = Math.sign(dx || 1) * (sx / 2 + .05);
        a.x = Math.min(width - px, Math.max(px, a.x - shift));
        b.x = Math.min(width - px, Math.max(px, b.x + shift));
      } else {
        const shift = Math.sign(dy || 1) * (sy / 2 + .05);
        a.y = Math.min(height - py, Math.max(py, a.y - shift));
        b.y = Math.min(height - py, Math.max(py, b.y + shift));
      }
    }
    if (!changed) break;
  }
  return new Map<number, Point>(fitted.map(({ id, x, y }) => [id, { x, y }]));
}

// Shared clockwise bend for the interactive SVG and independently authorized PNG.
export function curveControl(from: Point, to: Point): Point {
  const dx = to.x - from.x, dy = to.y - from.y;
  const span = Math.hypot(dx, dy);
  // Bound the visible bow on long edges; short links retain a gentle curve.
  const bend = span > 0 ? Math.min(.08, 26 / span) : 0;
  return { x: (from.x + to.x) / 2 - dy * bend,
    y: (from.y + to.y) / 2 + dx * bend };
}
