import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";

export type Point = { x: number; y: number };
export type NetworkPerson = { id: number; name: string; count: number };
type Connection = { a: number; b: number; count: number };
type Body = NetworkPerson & SimulationNodeDatum & { collision: number };
type Link = SimulationLinkDatum<Body> & { count: number };
export const NETWORK_FONT = '14px Georgia, "Noto Serif SC", serif';
export const NETWORK_EMPHASIS_FONT = "600 " + NETWORK_FONT;

export function nodeRadius(count: number) {
  return Math.min(24, 9 + Math.sqrt(count) * 3);
}

export function labelRadius(
  person: NetworkPerson,
  context: CanvasRenderingContext2D | null,
) {
  const ink = context?.measureText(person.name);
  const halfWidth = Math.max(
    (ink?.width ?? [...person.name].length * 14) / 2,
    ink?.actualBoundingBoxLeft ?? 0,
    ink?.actualBoundingBoxRight ?? 0,
  );
  // A circle encloses the below-node label, including its corners and ink.
  // A conservative enclosing radius prevents label-label and label-node collisions.
  return (
    Math.max(22, Math.hypot(halfWidth + 4, nodeRadius(person.count) + 22)) + 5
  );
}

export function forceNetwork(
  people: NetworkPerson[],
  connections: Connection[],
) {
  const context = document.createElement("canvas").getContext("2d");
  if (context) {
    context.font = NETWORK_EMPHASIS_FONT;
    context.textAlign = "center";
  }
  const nodes: Body[] = [...people]
    .sort((a, b) => a.id - b.id)
    .map((person) => ({
      ...person,
      collision: labelRadius(person, context),
    }));
  const links: Link[] = connections
    .map(({ a, b, count }) => ({ source: a, target: b, count }))
    .sort(
      (a, b) =>
        Number(a.source) - Number(b.source) ||
        Number(a.target) - Number(b.target),
    );
  const connected = new Set(connections.flatMap(({ a, b }) => [a, b]));
  const simulation = forceSimulation(nodes)
    .force(
      "charge",
      forceManyBody<Body>()
        .strength((node) => (connected.has(node.id) ? -230 : -320))
        .distanceMax(1000),
    )
    .force(
      "link",
      forceLink<Body, Link>(links)
        .id((node) => node.id)
        .distance(
          (link) =>
            (link.source as Body).collision +
            (link.target as Body).collision +
            30,
        )
        .strength((link) =>
          Math.min(0.65, 0.24 + Math.sqrt(link.count) * 0.08),
        ),
    )
    .force(
      "collision",
      forceCollide<Body>((node) => node.collision)
        .strength(1)
        .iterations(3),
    )
    .force("center", forceCenter(0, 0).strength(0.3))
    .force(
      "x",
      forceX<Body>(0).strength((node) =>
        connected.has(node.id) ? 0.035 : 0.008,
      ),
    )
    .force(
      "y",
      forceY<Body>(0).strength((node) =>
        connected.has(node.id) ? 0.035 : 0.008,
      ),
    )
    .stop();
  // D3's deterministic phyllotaxis seed, seeded random source and fixed ticks
  // provide repeatable layout without a live animation or dangling timer.
  simulation.tick(nodes.length > 150 ? 180 : 240);
  return new Map(nodes.map((node) => [node.id, { x: node.x!, y: node.y! }]));
}

export function networkBounds(
  people: NetworkPerson[],
  positions: ReadonlyMap<number, Point>,
) {
  const context = document.createElement("canvas").getContext("2d");
  if (context) {
    context.font = NETWORK_EMPHASIS_FONT;
    context.textAlign = "center";
  }
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (const person of people) {
    const point = positions.get(person.id);
    if (!point) continue;
    const r = labelRadius(person, context);
    left = Math.min(left, point.x - r);
    right = Math.max(right, point.x + r);
    top = Math.min(top, point.y - r);
    bottom = Math.max(bottom, point.y + r);
  }
  return people.length
    ? { left, right, top, bottom }
    : { left: -1, right: 1, top: -1, bottom: 1 };
}
