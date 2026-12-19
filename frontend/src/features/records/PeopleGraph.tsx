import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState, EmptyState } from "@/components/ui/states";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { useSession } from "@/session/session-context";
import { currentResult } from "./data";
import { characterMatcher } from "./record-matches";
import { curveControl, fitNetwork, forceNetwork } from "./force-network";
import { readPublicInsights, usePublicArchiveData } from "./public-insights";
import "./people-graph.css";

import { Input, Select } from "@/components/ui/controls";

import { Button } from "@/components/ui/button";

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

function solveGraph(graph: ReturnType<typeof buildGraph> | undefined, term: string, threshold: number) {
  const needle = term.trim().toLowerCase();
  const nodes = (graph?.nodes ?? []).filter((node) =>
    !needle || [node.name, ...(node.nicknames ?? [])].some((name) => name.toLowerCase().includes(needle)));
  const ids = new Set(nodes.map(({ id }) => id));
  const edges = (graph?.edges ?? []).filter(({ a, b, count }) => count >= threshold && ids.has(a) && ids.has(b));
  return { nodes, edges, positions: forceNetwork([...ids], edges) };
}

function plotGraph({ nodes, edges, positions }: ReturnType<typeof solveGraph>, width = 680, height = 480) {
  const fitted = fitNetwork(positions, width, height);
  const plotted = nodes.map((node) => ({ ...node, ...fitted.get(node.id)! }));
  const byId = new Map(plotted.map((node) => [node.id, node]));
  return { plotted, byId, edges: edges.map(({ a, b, count }) => ({ a: byId.get(a)!, b: byId.get(b)!, count })) };
}

function renderPlot(
  { plotted, edges }: ReturnType<typeof plotGraph>, selected: number | null,
  offsets: Readonly<Record<number, Point>>, screen: { width: number; height: number },
) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1500;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "13px sans-serif";
  ctx.textAlign = "center";

  // The trusted node list and edges come only from the fresh anonymous graph.
  // Import displacement, never the previous node label, count, or relationships.
  const positions = new Map<number, Point>();
  // Keep the original frame as a minimum, but fit labels in every export. A
  // freshly authorized long name can reach past the edges before any drag.
  let left = 0, right = 680, top = 0, bottom = 480;
  for (const node of plotted) {
    const offset = offsets[node.id];
    const dx = offset ? offset.x * 680 / screen.width : 0;
    const dy = offset ? offset.y * 480 / screen.height : 0;
    const valid = Number.isFinite(dx) && Number.isFinite(dy);
    const x = node.x + (valid ? dx : 0), y = node.y + (valid ? dy : 0);
    positions.set(node.id, { x, y });
    const text = ctx.measureText(node.name);
    const halfAdvance = text.width / 2;
    // Ink can extend beyond the advance width (e.g. mixed scripts or italics).
    left = Math.min(left, x - Math.max(24, halfAdvance, text.actualBoundingBoxLeft || 0) - 12);
    right = Math.max(right, x + Math.max(24, halfAdvance, text.actualBoundingBoxRight || 0) + 12);
    top = Math.min(top, y - 36);
    bottom = Math.max(bottom, y + 48);
  }
  const width = right - left, height = bottom - top;
  const scale = Math.min(canvas.width / width, canvas.height / height);
  ctx.translate((canvas.width - width * scale) / 2 - left * scale,
    (canvas.height - height * scale) / 2 - top * scale);
  ctx.scale(scale, scale);
  ctx.strokeStyle = "#a33a2a";
  for (const { a, b, count } of edges) {
    const from = positions.get(a.id), to = positions.get(b.id);
    if (!from || !to) continue;
    ctx.globalAlpha = selected == null || [a.id, b.id].includes(selected) ? .44 : .12;
    ctx.lineWidth = Math.max(1, Math.min(6, count));
    const control = curveControl(from, to);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(control.x, control.y, to.x, to.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  for (const node of plotted) {
    const { x, y } = positions.get(node.id)!;
    ctx.fillStyle = node.id === selected ? "#b99567" : "#dbcaaf";
    ctx.beginPath();
    ctx.arc(x, y, 7 + Math.min(17, Math.sqrt(node.count) * 3), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#251f18";
    ctx.fillText(node.name, x, y + 31);
  }
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
}

type Point = { x: number; y: number };
type Camera = Point & { scale: number };
type Motion =
  | { kind: "drag"; pointer: number; person: number | null; start: Point; at: Point; moved: boolean }
  | { kind: "pinch"; camera: Camera; anchor: Point; begin: Point; span: number };
const origin: Point = { x: 0, y: 0 };
const fit: Camera = { ...origin, scale: 1 };

function midpoint(a: Point, b: Point): Point { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

function zoomAt(camera: Camera, factor: number, anchor: Point, delta = origin): Camera {
  const scale = Math.max(.75, Math.min(2, camera.scale * factor));
  const ratio = scale / camera.scale;
  return { scale, x: anchor.x - (anchor.x - camera.x) * ratio + delta.x,
    y: anchor.y - (anchor.y - camera.y) * ratio + delta.y };
}

export function PeopleGraph({ close, onPerson }: { close: () => void; onPerson?: (id: number) => void }) {
  const active = useRef<AbortController | null>(null);
  const [exportStatus, setExportStatus] = useState<"idle" | "working" | "error" | "revoked">("idle");
  const { snapshot } = useSession();
  const query = usePublicArchiveData("graph");
  const data = currentResult(query);
  const [term, setTerm] = useState("");
  const [threshold, setThreshold] = useState(1);
  const [selection, setSelection] = useState<number | null>(null);
  const [camera, setCamera] = useState(fit);
  const [offsets, setOffsets] = useState<Record<number, Point>>({});
  const [hover, setHover] = useState<number | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const { scale } = camera;
  const points = useRef(new Map<number, Point>());
  const motion = useRef<Motion | null>(null);
  const clickPerson = useRef<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(680);
  const width = Math.round(canvasWidth * scale);
  const canvasHeight = Math.max(220, Math.min(480, canvasWidth * (480 / 680)));
  const height = Math.round(canvasHeight * scale);
  const graph = useMemo(() => data && buildGraph(data), [data]);
  const solved = useMemo(() => solveGraph(graph, term, threshold), [graph, term, threshold]);
  const { plotted, byId, edges } = useMemo(() => plotGraph(solved, width, height), [solved, width, height]);
  const hasCanvas = !query.isError && plotted.length > 0;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!hasCanvas || !canvas) return;
    const measure = () => { if (canvas.clientWidth > 0) setCanvasWidth(canvas.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    const svg = canvas.querySelector("svg");
    const wheel = (event: WheelEvent) => {
      if (!svg || !event.deltaY || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const box = svg.getBoundingClientRect();
      const anchor = { x: event.clientX - box.left, y: event.clientY - box.top };
      setCamera((view) => zoomAt(view, event.deltaY < 0 ? 1.12 : 1 / 1.12, anchor));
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
  const selected = byId.get(selection ?? -1);
  const toggle = (id: number) => setSelection((previous) => previous === id ? null : id);
  const hovered = byId.get(hover ?? -1);
  const hoveredEdge = hoverEdge === null ? undefined : edges.find(({ a, b }) => a.id + ":" + b.id === hoverEdge);
  function position(node: Point & { id: number }): Point {
    const offset = offsets[node.id] ?? origin;
    return { x: node.x + offset.x * scale, y: node.y + offset.y * scale };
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
    setHoverEdge(null);
    const [a, b] = [...points.current.values()];
    if (a && b) {
      const begin = midpoint(a, b);
      const box = event.currentTarget.getBoundingClientRect();
      motion.current = { kind: "pinch", camera, begin,
        anchor: { x: begin.x - box.left, y: begin.y - box.top }, span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
      setHover(null);
      return;
    }
    const node = event.target instanceof Element && event.target.closest("[data-person-id]");
    const person = node ? Number(node.getAttribute("data-person-id")) : null;
    motion.current = { kind: "drag", pointer: event.pointerId, person, start: begin,
      at: person === null ? camera : offsets[person] ?? origin, moved: false };
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (points.current.has(event.pointerId)) points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const op = motion.current;
    if (op?.kind === "pinch") {
      const [a, b] = [...points.current.values()];
      if (a && b) {
        const now = midpoint(a, b);
        setCamera(zoomAt(op.camera, Math.hypot(a.x - b.x, a.y - b.y) / op.span, op.anchor,
          { x: now.x - op.begin.x, y: now.y - op.begin.y }));
      }
    } else if (op?.kind === "drag" && op.pointer === event.pointerId) {
      const dx = event.clientX - op.start.x, dy = event.clientY - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) < 5) return;
      op.moved = true;
      setHover(null);
      const id = op.person;
      if (id === null) setCamera((previous) => ({ ...previous, x: op.at.x + dx, y: op.at.y + dy }));
      else setOffsets((previous) => ({ ...previous, [id]: { x: op.at.x + dx / scale, y: op.at.y + dy / scale } }));
    }
  }
  function end(event: PointerEvent<SVGSVGElement>) {
    const wasTouch = points.current.delete(event.pointerId);
    const op = motion.current;
    if (!op || (op.kind === "pinch" && !wasTouch) || (op.kind === "drag" && op.pointer !== event.pointerId)) return;
    motion.current = null;
    if (event.type !== "pointerup" || op.kind !== "drag" || op.moved || op.person === null || !byId.has(op.person)) return;
    clickPerson.current = op.person;
  }

  function activatePointerClick() {
    const person = clickPerson.current;
    clickPerson.current = null;
    if (person === null || !byId.has(person)) return;
    // Wait for the browser click to finish on this SVG before replacing its dialog.
    // Replacing it on pointerup lets the synthesized touch click hit the next page.
    if (onPerson) { active.current?.abort(); onPerson(person); }
    else toggle(person);
  }


  // Invalidate in-flight exports on unmount, route/account scope changes,
  // and clearing/replacing the legacy credential before the next render.
  useLayoutEffect(() => {
    setExportStatus("idle");
    const unsubscribe = appBrowserCredentials.subscribe(() => active.current?.abort());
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
    if (active.current || !plotted.length) return;
    const request = new AbortController();
    active.current = request;
    setExportStatus("working");
    try {
      // The on-screen graph is not permission evidence. Recheck every category
      // and person anonymously and derive the PNG exclusively from new results.
      const fresh = await readPublicInsights(request.signal);
      if (request.signal.aborted) return;
      const verified = plotGraph(solveGraph(buildGraph(fresh), term, threshold));
      if (!fresh.records.length || !verified.plotted.length ||
          (edges.length > 0 && verified.edges.length === 0)) {
        setExportStatus("revoked");
        void query.refetch();
        return;
      }
      const result = await renderPlot(verified, verified.byId.has(selection ?? -1) ? selection : null,
        offsets, { width: canvasWidth, height: canvasHeight });
      if (request.signal.aborted) return;
      if (!result) throw new Error("PNG unavailable");
      const output = URL.createObjectURL(result);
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
    <Dialog open title="人物关系图谱" onOpenChange={(open) => { if (!open) dismiss(); }}>
      <div className="people-graph">
        <p>节点越大，出场次数越多；连线越粗，共同出场次数越多。仅统计公开史事。</p>
        <div className="people-graph-controls">
          <label>搜索人物<Input type="search" value={term} onChange={(event) => {
            setTerm(event.currentTarget.value); setSelection(null); setHover(null); setHoverEdge(null); setOffsets({});
            setCamera((view) => ({ ...view, ...origin }));
          }} /></label>
          <label>最少共同出场<Select value={threshold} onChange={(event) => setThreshold(Number(event.currentTarget.value))}>
            {[1, 2, 3, 5, 10].map((value) => <option value={value} key={value}>{value} 次</option>)}
          </Select></label>
          <Button variant="unstyled" type="button" onClick={() => setCamera((view) => ({ ...view, scale: Math.min(2, view.scale + .25) }))}>放大</Button>
          <Button variant="unstyled" type="button" onClick={() => setCamera((view) => ({ ...view, scale: Math.max(.75, view.scale - .25) }))}>缩小</Button>
          <Button variant="unstyled" type="button" disabled={!plotted.length || exportStatus === "working"} onClick={() => { void download(); }}>
            {exportStatus === "working" ? "正在核对公开关系…" : "下载 PNG"}
          </Button>
          <Button variant="unstyled" type="button" onClick={() => { setTerm(""); setThreshold(1); setCamera(fit); setOffsets({}); setHover(null); setHoverEdge(null); setSelection(null); }}>重置</Button>
        </div>
        {exportStatus === "error" && <p role="alert">无法核对公开数据或生成图片，未下载。请重试。</p>}
        {exportStatus === "revoked" && <p role="alert">筛选范围内的公开图谱已失效，未下载。</p>}
        {query.isError ? <ErrorState title="图谱加载失败" onRetry={() => { void query.refetch(); }} />
          : !graph ? <LoadingState label="正在加载关系图谱" />
          : !plotted.length ? <EmptyState title="暂无匹配人物" />
          : <><div ref={canvasRef} className="people-graph-canvas" tabIndex={0} aria-label="图谱画布，可滚动">
            <svg className="people-graph-plot" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true"
              onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onClick={activatePointerClick}>
              <g transform={`translate(${camera.x}, ${camera.y})`}>
                {edges.map(({ a, b, count }) => {
                  const from = position(a), to = position(b);
                  const edgeKey = a.id + ":" + b.id;
                  const control = curveControl(from, to);
                  return <path key={edgeKey} className="people-graph-edge"
                    d={`M ${from.x} ${from.y} Q ${control.x} ${control.y} ${to.x} ${to.y}`}
                    strokeWidth={Math.max(1, Math.min(6, count))}
                    opacity={hoverEdge === edgeKey ? .85 : !selected || [a.id, b.id].includes(selected.id) ? .48 : .12}
                    onPointerEnter={(event) => { if (event.pointerType === "mouse" && !motion.current) setHoverEdge(edgeKey); }}
                    onPointerLeave={() => setHoverEdge((current) => current === edgeKey ? null : current)} />;
                })}
                {plotted.map((node) => {
                  const { x, y } = position(node);
                  const radius = (7 + Math.min(17, Math.sqrt(node.count) * 3)) * scale;
                  const labelY = canvasWidth < 400 && y < height / 2 ? y - radius - 5 : y + radius + 16;
                  return <g key={node.id} data-person-id={node.id} className={selected?.id === node.id ? "is-selected" : ""}
                    onPointerEnter={(event) => { if (event.pointerType === "mouse" && !motion.current) setHover(node.id); }}
                    onPointerLeave={() => setHover((current) => current === node.id ? null : current)}>
                    <rect className="people-graph-hit" x={x - 22} y={y - 22} width={44} height={44} fill="transparent" />
                    <circle cx={x} cy={y} r={radius} />
                    <text x={x} y={labelY} textAnchor="middle">{node.name}</text>
                  </g>;
                })}
              </g>
            </svg>
          </div>
          <p className="people-graph-key">{hovered ? `${hovered.name} · 出场 ${hovered.count} 次` : hoveredEdge ? `共同出现 ${hoveredEdge.count} 次` : "● 人物节点　— 共同出场关系"}</p>
          <div aria-live="polite">
            {selected ? <>
              <h3>{selected.name} · 出场 {selected.count} 次</h3>
              {onPerson && <Button variant="unstyled" type="button" onClick={() => { active.current?.abort(); onPerson(selected.id); }}>查看人物详情</Button>}
              <ul>{edges.filter((edge) => edge.a.id === selected.id || edge.b.id === selected.id).map((edge) => {
                const other = edge.a.id === selected.id ? edge.b : edge.a;
                return <li key={other.id}>{other.name} · 共同出场 {edge.count} 次</li>;
              })}</ul>
              {!edges.some((edge) => [edge.a.id, edge.b.id].includes(selected.id)) && <p>当前筛选下没有共同出场。</p>}
            </> : <p>{plotted.length} 位人物，{edges.length} 条关系。选择人物查看详情。</p>}
          </div>
          <ul className="people-graph-nodes" aria-label="选择图谱人物">{plotted.map((node) => <li key={node.id}>
            <Button variant="unstyled" type="button" aria-pressed={selected?.id === node.id} onClick={() => toggle(node.id)}>{node.name}（{node.count}）</Button>
          </li>)}</ul></>}
      </div>
    </Dialog>
  );
}
