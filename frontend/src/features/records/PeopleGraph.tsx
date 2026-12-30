import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { Focus, Maximize, Minus, Plus, RotateCcw } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState, EmptyState } from "@/components/ui/states";
import { Input, Select } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { useSession } from "@/session/session-context";
import { currentResult } from "./data";
import { characterMatcher } from "./record-matches";
import {
  forceNetwork,
  networkBounds,
  nodeRadius,
  NETWORK_FONT,
  NETWORK_EMPHASIS_FONT,
  type Point,
} from "./force-network";
import { readPublicInsights, usePublicArchiveData } from "./public-insights";
import "./people-graph.css";

type PublicData = Awaited<ReturnType<typeof readPublicInsights>>;

function buildGraph(data: PublicData) {
  const nodes = data.people.map((person) => ({ ...person, count: 0 }));
  const edges = new Map<string, { a: number; b: number; count: number }>();
  for (const record of data.records) {
    const related = nodes.filter(characterMatcher(record));
    related.forEach((person, index) => {
      person.count++;
      for (const next of related.slice(index + 1)) {
        const key = person.id + ":" + next.id;
        const edge = edges.get(key);
        if (edge) edge.count++;
        else edges.set(key, { a: person.id, b: next.id, count: 1 });
      }
    });
  }
  return { nodes, edges: [...edges.values()] };
}
function solveGraph(
  graph: ReturnType<typeof buildGraph> | undefined,
  threshold: number,
) {
  const nodes = graph?.nodes ?? [];
  const edges = (graph?.edges ?? []).filter(({ count }) => count >= threshold);
  return { nodes, edges, positions: forceNetwork(nodes, edges) };
}
type Network = ReturnType<typeof solveGraph>;
type Camera = Point & { scale: number };
type Size = { width: number; height: number };
type Motion =
  | {
      kind: "drag";
      pointer: number;
      person: number | null;
      start: Point;
      at: Point;
      moved: boolean;
    }
  | {
      kind: "pinch";
      camera: Camera;
      anchor: Point;
      begin: Point;
      span: number;
    };
const origin: Point = { x: 0, y: 0 };
const midpoint = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});
const lineWidth = (count: number) =>
  Math.min(4, 0.85 + Math.sqrt(count) * 0.65);
function zoomAt(
  camera: Camera,
  factor: number,
  anchor: Point,
  delta = origin,
): Camera {
  const scale = Math.max(0.08, Math.min(3.5, camera.scale * factor));
  const ratio = scale / camera.scale;
  return {
    scale,
    x: anchor.x - (anchor.x - camera.x) * ratio + delta.x,
    y: anchor.y - (anchor.y - camera.y) * ratio + delta.y,
  };
}
function fitGraph(
  graph: Network,
  size: Size,
  offsets: Readonly<Record<number, Point>> = {},
): Camera {
  const bounds = networkBounds(graph.nodes, displaced(graph, offsets));
  const usableHeight = Math.max(160, size.height - 52);
  const scale = Math.max(
    0.08,
    Math.min(
      1.25,
      (size.width - 28) / (bounds.right - bounds.left),
      (usableHeight - 28) / (bounds.bottom - bounds.top),
    ),
  );
  return {
    scale,
    x: size.width / 2 - ((bounds.left + bounds.right) / 2) * scale,
    y: usableHeight / 2 - ((bounds.top + bounds.bottom) / 2) * scale,
  };
}
function displaced(graph: Network, offsets: Readonly<Record<number, Point>>) {
  return new Map(
    [...graph.positions].map(([id, p]) => [
      id,
      { x: p.x + (offsets[id]?.x ?? 0), y: p.y + (offsets[id]?.y ?? 0) },
    ]),
  );
}
function relatedIds(graph: Network, selected: number | null) {
  return new Set(
    selected === null
      ? []
      : [
          selected,
          ...graph.edges
            .filter(({ a, b }) => a === selected || b === selected)
            .map(({ a, b }) => (a === selected ? b : a)),
        ],
  );
}
type MarkState = "normal" | "selected" | "related";
const markState = (
  id: number,
  selected: number | null,
  related: ReadonlySet<number>,
): MarkState =>
  id === selected ? "selected" : related.has(id) ? "related" : "normal";

function markGlyph(name: string) {
  // A decorative initial from the already public display name only. Never
  // derive a mark from hidden identifiers, account details, or aliases.
  return (
    [...name.trim()]
      .reverse()
      .find((letter) => /[\p{Script=Han}A-Za-z]/u.test(letter)) ?? ""
  );
}
const markRingRadius = (radius: number) => radius - 2.7;
const markFontSize = (radius: number) => Math.max(12, radius * 0.98);
const markFont = (radius: number) =>
  NETWORK_EMPHASIS_FONT.replace("14px", markFontSize(radius) + "px");

function readPlotPalette(element: HTMLElement) {
  const css = getComputedStyle(element);
  const color = (name: string) =>
    css.getPropertyValue("--graph-" + name).trim();
  const mark = (state: MarkState) => ({
    fill: color(state + "-fill"),
    stroke: color(state + "-stroke"),
    ring: color(state + "-ring"),
    glyph: color(state + "-glyph"),
    label: color(state + "-label"),
  });
  return {
    bg: color("bg"),
    text: color("text"),
    primary: color("primary"),
    edge: color("edge"),
    stroke: color("normal-stroke"),
    normal: mark("normal"),
    selected: mark("selected"),
    related: mark("related"),
  };
}
async function renderPlot(
  graph: Network,
  selected: number | null,
  offsets: Readonly<Record<number, Point>>,
  colors: ReturnType<typeof readPlotPalette>,
) {
  await document.fonts.ready;
  const positions = displaced(graph, offsets);
  const bounds = networkBounds(graph.nodes, positions);
  const worldWidth = bounds.right - bounds.left + 50,
    worldHeight = bounds.bottom - bounds.top + 50;
  const scale = Math.min(2.5, 3200 / Math.max(worldWidth, worldHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1200, Math.ceil(worldWidth * scale));
  canvas.height = Math.max(850, Math.ceil(worldHeight * scale)) + 144;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = colors.text;
  ctx.font = '600 30px Georgia, "Noto Serif SC", serif';
  ctx.fillText("十五班史记 · 人物关系图谱", 40, 54);
  ctx.font = '18px Georgia, "Noto Serif SC", serif';
  ctx.fillText(
    `${graph.nodes.length} 位人物 · ${graph.edges.length} 条共同出场关系`,
    40,
    84,
  );
  ctx.strokeStyle = colors.stroke;
  ctx.beginPath();
  ctx.moveTo(40, 102);
  ctx.lineTo(canvas.width - 40, 102);
  ctx.stroke();
  ctx.fillText(
    "仅统计公开史事中的共同出场，不表示现实亲密程度、社会地位或评价。",
    40,
    canvas.height - 36,
  );
  ctx.save();
  ctx.translate(
    canvas.width / 2 - ((bounds.left + bounds.right) / 2) * scale,
    canvas.height / 2 + 25 - ((bounds.top + bounds.bottom) / 2) * scale,
  );
  ctx.scale(scale, scale);
  const related = relatedIds(graph, selected);
  for (const { a, b, count } of graph.edges) {
    const from = positions.get(a)!,
      to = positions.get(b)!;
    const active = selected === a || selected === b;
    ctx.globalAlpha = selected === null || active ? 0.72 : 0.17;
    ctx.strokeStyle = active ? colors.primary : colors.edge;
    ctx.lineWidth = lineWidth(count) + (active ? 1 : 0);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.font = NETWORK_FONT;
  ctx.textAlign = "center";
  for (const node of graph.nodes) {
    const { x, y } = positions.get(node.id)!;
    ctx.globalAlpha = selected === null || related.has(node.id) ? 1 : 0.35;
    const state = markState(node.id, selected, related);
    const mark = colors[state];
    const radius = nodeRadius(node.count);
    ctx.fillStyle = mark.fill;
    ctx.strokeStyle = mark.stroke;
    ctx.lineWidth = state === "normal" ? 1.2 : 1.7;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = mark.ring;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(x, y, markRingRadius(radius), 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = markFont(radius);
    ctx.fillStyle = mark.glyph;
    ctx.textBaseline = "middle";
    ctx.fillText(markGlyph(node.name), x, y);
    ctx.textBaseline = "alphabetic";
    ctx.font = state === "normal" ? NETWORK_FONT : NETWORK_EMPHASIS_FONT;
    ctx.fillStyle = mark.label;
    ctx.strokeStyle = colors.bg;
    ctx.lineWidth = 3;
    ctx.strokeText(node.name, x, y + radius + 17);
    ctx.fillText(node.name, x, y + radius + 17);
  }
  ctx.restore();
  return new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
}

export function PeopleGraph({
  close,
  onPerson,
}: {
  close: () => void;
  onPerson?: (id: number) => void;
}) {
  const active = useRef<AbortController | null>(null);
  const [exportStatus, setExportStatus] = useState<
    "idle" | "working" | "error" | "revoked"
  >("idle");
  const { snapshot } = useSession();
  const query = usePublicArchiveData("graph");
  const data = currentResult(query);
  const [term, setTerm] = useState("");
  const [threshold, setThreshold] = useState(1);
  const [selection, setSelection] = useState<number | null>(null);
  const [offsets, setOffsets] = useState<Record<number, Point>>({});
  const [camera, setCamera] = useState<Camera>({ ...origin, scale: 1 });
  const [fontsReady, setFontsReady] = useState(false);
  useLayoutEffect(() => {
    let mounted = true;
    void document.fonts.ready.then(() => {
      if (mounted) setFontsReady(true);
    });
    return () => {
      mounted = false;
    };
  }, []);
  const [size, setSize] = useState<Size>({ width: 680, height: 480 });
  const points = useRef(new Map<number, Point>());
  const motion = useRef<Motion | null>(null);
  const clickPerson = useRef<number | "blank" | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const graph = useMemo(() => data && buildGraph(data), [data]);
  const solved = useMemo(
    () => solveGraph(fontsReady ? graph : undefined, threshold),
    [fontsReady, graph, threshold],
  );
  const { nodes, edges } = solved;
  const positions = useMemo(
    () => displaced(solved, offsets),
    [solved, offsets],
  );
  const selected = nodes.find((node) => node.id === selection);
  const related = relatedIds(solved, selected?.id ?? null);
  const neighbours = selected
    ? edges.filter(({ a, b }) => a === selected.id || b === selected.id)
    : [];
  const needle = term.trim().toLowerCase();
  const directory = nodes.filter(
    (node) =>
      !needle ||
      [node.name, ...(node.nicknames ?? [])].some((name) =>
        name.toLowerCase().includes(needle),
      ),
  );
  const hasCanvas = !query.isError && nodes.length > 0;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!hasCanvas || !canvas) return;
    const measure = () => {
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (width && height) setSize({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    const svg = canvas.querySelector("svg");
    const wheel = (event: WheelEvent) => {
      if (!svg || !event.deltaY || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const box = svg.getBoundingClientRect();
      setCamera((view) =>
        zoomAt(view, event.deltaY < 0 ? 1.15 : 1 / 1.15, {
          x: event.clientX - box.left,
          y: event.clientY - box.top,
        }),
      );
    };
    svg?.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      svg?.removeEventListener("wheel", wheel);
      points.current.clear();
      motion.current = null;
      clickPerson.current = null;
    };
  }, [hasCanvas]);
  useLayoutEffect(() => {
    setOffsets({});
    setCamera(fitGraph(solved, size));
  }, [solved, size]);
  const center = { x: size.width / 2, y: size.height / 2 };
  function locate(id: number) {
    if (!positions.has(id)) return;
    setSelection(id);
    const ids = relatedIds(solved, id);
    const neighbours = solved.nodes.filter((node) => ids.has(node.id));
    // Frame the selected person and their complete neighbourhood, rather
    // than centring at a zoom that pushes their names off the phone.
    setCamera(fitGraph({ ...solved, nodes: neighbours }, size, offsets));
  }
  function selectNode(id: number) {
    if (selected?.id === id) setSelection(null);
    else locate(id);
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    clickPerson.current = null;
    const begin = { x: event.clientX, y: event.clientY };
    if (event.pointerType === "touch") {
      if (points.current.size >= 2) return;
      points.current.set(event.pointerId, begin);
    } else if (motion.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const [a, b] = [...points.current.values()];
    if (a && b) {
      const begin = midpoint(a, b);
      const box = event.currentTarget.getBoundingClientRect();
      motion.current = {
        kind: "pinch",
        camera,
        begin,
        anchor: { x: begin.x - box.left, y: begin.y - box.top },
        span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      };
      return;
    }
    const node =
      event.target instanceof Element &&
      event.target.closest("[data-person-id]");
    const person = node ? Number(node.getAttribute("data-person-id")) : null;
    motion.current = {
      kind: "drag",
      pointer: event.pointerId,
      person,
      start: begin,
      at: person === null ? camera : (offsets[person] ?? origin),
      moved: false,
    };
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (points.current.has(event.pointerId))
      points.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    const op = motion.current;
    if (op?.kind === "pinch") {
      const [a, b] = [...points.current.values()];
      if (a && b) {
        const now = midpoint(a, b);
        setCamera(
          zoomAt(
            op.camera,
            Math.hypot(a.x - b.x, a.y - b.y) / op.span,
            op.anchor,
            { x: now.x - op.begin.x, y: now.y - op.begin.y },
          ),
        );
      }
    } else if (op?.kind === "drag" && op.pointer === event.pointerId) {
      const dx = event.clientX - op.start.x,
        dy = event.clientY - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) < 5) return;
      op.moved = true;
      const id = op.person;
      if (id === null)
        setCamera((previous) => ({
          ...previous,
          x: op.at.x + dx,
          y: op.at.y + dy,
        }));
      else
        setOffsets((previous) => ({
          ...previous,
          [id]: {
            x: op.at.x + dx / camera.scale,
            y: op.at.y + dy / camera.scale,
          },
        }));
    }
  }
  function end(event: PointerEvent<SVGSVGElement>) {
    const wasTouch = points.current.delete(event.pointerId);
    const op = motion.current;
    if (
      !op ||
      (op.kind === "pinch" && !wasTouch) ||
      (op.kind === "drag" && op.pointer !== event.pointerId)
    )
      return;
    motion.current = null;
    if (event.type === "pointerup" && op.kind === "drag" && !op.moved)
      clickPerson.current = op.person ?? "blank";
  }
  function activatePointerClick() {
    const person = clickPerson.current;
    clickPerson.current = null;
    if (person === "blank") setSelection(null);
    else if (person !== null && positions.has(person)) selectNode(person);
  }
  useLayoutEffect(() => {
    setExportStatus("idle");
    const unsubscribe = appBrowserCredentials.subscribe(() =>
      active.current?.abort(),
    );
    return () => {
      unsubscribe();
      active.current?.abort();
      active.current = null;
    };
  }, [snapshot.epoch, snapshot.identity?.id, snapshot.status]);
  function dismiss() {
    active.current?.abort();
    close();
  }
  async function download() {
    if (active.current || !nodes.length) return;
    const request = new AbortController();
    active.current = request;
    setExportStatus("working");
    try {
      const fresh = await readPublicInsights(request.signal);
      if (request.signal.aborted) return;
      await document.fonts.ready;
      if (request.signal.aborted) return;
      const verified = solveGraph(buildGraph(fresh), threshold);
      if (
        !fresh.records.length ||
        !verified.nodes.length ||
        (edges.length > 0 && verified.edges.length === 0)
      ) {
        setExportStatus("revoked");
        void query.refetch();
        return;
      }
      // Export only the freshly anonymous authorized labels and edges; offsets
      // may reposition surviving IDs but never supply any previous node data.
      if (!canvasRef.current) return;
      const blob = await renderPlot(
        verified,
        verified.positions.has(selection ?? -1) ? selection : null,
        offsets,
        readPlotPalette(canvasRef.current),
      );
      if (request.signal.aborted) return;
      if (!blob) throw new Error("PNG unavailable");
      const output = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = output;
      link.download = "15班史记-人物关系图谱.png";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(output), 1000);
      setExportStatus("idle");
    } catch {
      if (!request.signal.aborted) setExportStatus("error");
    } finally {
      if (active.current === request) {
        active.current = null;
        if (request.signal.aborted) setExportStatus("idle");
      }
    }
  }
  return (
    <Dialog
      open
      title="人物关系图谱"
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <div className="people-graph">
        <p className="people-graph-intro">
          史事共同出场 · 仅统计公开史事，不表示现实亲密程度、社会地位或评价。
        </p>
        <div className="people-graph-controls">
          <label>
            搜索人物
            <Input
              type="search"
              value={term}
              onChange={(event) => setTerm(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && directory.length)
                  locate(directory[0]!.id);
              }}
              placeholder="姓名或史称"
            />
          </label>
          <label>
            最少共同出场
            <Select
              value={threshold}
              onChange={(event) =>
                setThreshold(Number(event.currentTarget.value))
              }
            >
              {[1, 2, 3, 5, 10].map((value) => (
                <option value={value} key={value}>
                  {value} 次
                </option>
              ))}
            </Select>
          </label>
          <Button
            variant="outline"
            type="button"
            disabled={!nodes.length || exportStatus === "working"}
            onClick={() => {
              void download();
            }}
          >
            {exportStatus === "working" ? "正在核对公开关系…" : "下载 PNG"}
          </Button>
        </div>
        {exportStatus === "error" && (
          <p role="alert">无法核对公开数据或生成图片，未下载。请重试。</p>
        )}
        {exportStatus === "revoked" && (
          <p role="alert">筛选范围内的公开图谱已失效，未下载。</p>
        )}
        {query.isError ? (
          <ErrorState
            title="图谱加载失败"
            onRetry={() => {
              void query.refetch();
            }}
          />
        ) : !graph || !fontsReady ? (
          <LoadingState label="正在加载关系图谱" />
        ) : !nodes.length ? (
          <EmptyState title="暂无匹配人物" />
        ) : (
          <div className="people-graph-body">
            <div className="people-graph-stage">
              <div
                ref={canvasRef}
                className="people-graph-canvas"
                tabIndex={0}
                aria-label="图谱画布，可拖动与缩放"
              >
                <svg
                  className="people-graph-plot"
                  width={size.width}
                  height={size.height}
                  aria-hidden="true"
                  onPointerDown={start}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                  onLostPointerCapture={end}
                  onClick={activatePointerClick}
                >
                  <g
                    transform={`translate(${camera.x}, ${camera.y}) scale(${camera.scale})`}
                  >
                    {edges.map(({ a, b, count }) => {
                      const from = positions.get(a)!,
                        to = positions.get(b)!;
                      const active = selected?.id === a || selected?.id === b;
                      return (
                        <line
                          key={a + ":" + b}
                          className={`people-graph-edge${active ? " is-active" : ""}`}
                          x1={from.x}
                          y1={from.y}
                          x2={to.x}
                          y2={to.y}
                          strokeWidth={lineWidth(count) + (active ? 1 : 0)}
                          opacity={!selected || active ? 0.72 : 0.16}
                        />
                      );
                    })}
                    {nodes.map((node) => {
                      const { x, y } = positions.get(node.id)!;
                      const radius = nodeRadius(node.count);
                      const showLabel =
                        related.has(node.id) ||
                        camera.scale >= 0.8 ||
                        (camera.scale >= 0.5 && node.count >= 3) ||
                        nodes.length <= 12;
                      const state = markState(
                        node.id,
                        selected?.id ?? null,
                        related,
                      );
                      const ring = markRingRadius(radius);
                      return (
                        <g
                          key={node.id}
                          data-person-id={node.id}
                          className={`is-${state}`}
                          opacity={!selected || related.has(node.id) ? 1 : 0.32}
                        >
                          <rect
                            x={x - 22}
                            y={y - 22}
                            width={44}
                            height={44}
                            fill="transparent"
                          />
                          <circle
                            className="people-graph-node-disc"
                            cx={x}
                            cy={y}
                            r={radius}
                          />
                          <path
                            className="people-graph-node-ring"
                            d={`M ${x - ring} ${y} a ${ring} ${ring} 0 1 0 ${ring * 2} 0 a ${ring} ${ring} 0 1 0 ${-ring * 2} 0`}
                          />
                          {radius * 2 * camera.scale >= 14 && (
                            <text
                              className="people-graph-node-mark"
                              x={x}
                              y={y}
                              fontSize={markFontSize(radius)}
                              dominantBaseline="central"
                              textAnchor="middle"
                            >
                              {markGlyph(node.name)}
                            </text>
                          )}
                          {showLabel && (
                            <text
                              className="people-graph-node-label"
                              x={x}
                              y={y + radius + 17}
                              textAnchor="middle"
                            >
                              {node.name}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                </svg>
              </div>
              <div className="people-graph-zoom">
                <output>{Math.round(camera.scale * 100)}%</output>
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label="缩小"
                  onClick={() => setCamera((v) => zoomAt(v, 1 / 1.25, center))}
                >
                  <Minus size={18} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label="放大"
                  onClick={() => setCamera((v) => zoomAt(v, 1.25, center))}
                >
                  <Plus size={18} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label="适应画布"
                  onClick={() => setCamera(fitGraph(solved, size, offsets))}
                >
                  <Maximize size={17} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label="重置"
                  onClick={() => {
                    setTerm("");
                    setThreshold(1);
                    setSelection(null);
                    setOffsets({});
                    setCamera(fitGraph(solved, size));
                  }}
                >
                  <RotateCcw size={17} />
                </Button>
              </div>
            </div>
            <div className="people-graph-summary">
              <span>
                {nodes.length} 位人物，{edges.length} 条关系。
              </span>
              <span>节点大小 = 出场次数 · 线宽 = 共同出场</span>
            </div>
            <div className="people-graph-details" aria-live="polite">
              <section aria-label="当前人物关系">
                {selected ? (
                  <>
                    <div className="people-graph-selection">
                      <h3>{selected.name}</h3>
                      {onPerson && (
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => {
                            active.current?.abort();
                            onPerson(selected.id);
                          }}
                        >
                          查看人物详情
                        </Button>
                      )}
                    </div>
                    <dl className="people-graph-stats">
                      <div>
                        <dt>出场次数</dt>
                        <dd>{selected.count}</dd>
                      </div>
                      <div>
                        <dt>共同出场人物</dt>
                        <dd>{neighbours.length}</dd>
                      </div>
                      <div>
                        <dt>累计共同出场次数</dt>
                        <dd>
                          {neighbours.reduce(
                            (sum, edge) => sum + edge.count,
                            0,
                          )}
                        </dd>
                      </div>
                    </dl>
                    <ul className="people-graph-relations">
                      {neighbours.map((edge) => {
                        const other = nodes.find(
                          (node) =>
                            node.id ===
                            (edge.a === selected.id ? edge.b : edge.a),
                        )!;
                        return (
                          <li key={other.id}>
                            <span>
                              {other.name} · 共同出场 {edge.count} 次
                            </span>
                            <Button
                              variant="ghost"
                              size="icon"
                              type="button"
                              aria-label={`定位${other.name}`}
                              onClick={() => locate(other.id)}
                            >
                              <Focus size={16} />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                    {!neighbours.length && <p>当前筛选下没有共同出场。</p>}
                  </>
                ) : (
                  <p>选择人物，查看公开共同出场关系及关联史事。</p>
                )}
              </section>
              <section aria-label="人物目录">
                <h3>
                  人物目录 <small>{directory.length}</small>
                </h3>
                {directory.length ? (
                  <ul className="people-graph-nodes" aria-label="选择图谱人物">
                    {directory.map((node) => (
                      <li key={node.id}>
                        <Button
                          variant="ghost"
                          type="button"
                          aria-pressed={selected?.id === node.id}
                          onClick={() => locate(node.id)}
                        >
                          {node.name}（{node.count}）
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>暂无匹配人物</p>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
