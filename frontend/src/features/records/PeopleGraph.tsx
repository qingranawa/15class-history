import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState, EmptyState } from "@/components/ui/states";
import { appBrowserCredentials } from "@/session/browser-credentials";
import { useSession } from "@/session/session-context";
import { currentResult } from "./data";
import { characterMatcher } from "./record-matches";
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

function plotGraph(graph: ReturnType<typeof buildGraph> | undefined, term: string, threshold: number, width = 680, height = 480) {
  const needle = term.trim().toLowerCase();
  const visible = (graph?.nodes ?? []).filter((node) =>
    !needle || [node.name, ...(node.nicknames ?? [])].some((name) => name.toLowerCase().includes(needle)));
  const verticalRadius = Math.min(height * (175 / 480), Math.max(0, height / 2 - 48));
  const plotted = visible.map((node, index) => {
    const angle = index * 2 * Math.PI / visible.length - Math.PI / 2;
    return { ...node, x: width / 2 + (visible.length === 1 ? 0 : width * (245 / 680) * Math.cos(angle)),
      y: height / 2 + (visible.length === 1 ? 0 : verticalRadius * Math.sin(angle)) };
  });
  const byId = new Map(plotted.map((node) => [node.id, node]));
  const edges = (graph?.edges ?? []).flatMap(({ a, b, count }) => {
    const from = byId.get(a), to = byId.get(b);
    return count >= threshold && from && to ? [{ a: from, b: to, count }] : [];
  });
  return { plotted, byId, edges };
}

function renderPlot({ plotted, edges }: ReturnType<typeof plotGraph>, selected: number | null) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1500;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = canvas.width / 680;
  ctx.translate(0, (canvas.height - 480 * scale) / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = "#756859";
  for (const { a, b, count } of edges) {
    ctx.globalAlpha = selected == null || [a.id, b.id].includes(selected) ? 1 : .12;
    ctx.lineWidth = Math.min(9, 1 + count);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.font = "13px sans-serif";
  ctx.textAlign = "center";
  for (const node of plotted) {
    ctx.fillStyle = node.id === selected ? "#b99567" : "#dbcaaf";
    ctx.beginPath();
    ctx.arc(node.x, node.y, 7 + Math.min(17, Math.sqrt(node.count) * 3), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#251f18";
    ctx.fillText(node.name, node.x, node.y + 31);
  }
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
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
  const [scale, setScale] = useState(1);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(680);
  const width = Math.round(canvasWidth * scale);
  const height = Math.round(Math.max(220, Math.min(480, canvasWidth * (480 / 680))) * scale);
  const graph = useMemo(() => data && buildGraph(data), [data]);
  const { plotted, byId, edges } = plotGraph(graph, term, threshold, width, height);
  const hasCanvas = !query.isError && plotted.length > 0;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!hasCanvas || !canvas) return;
    const measure = () => { if (canvas.clientWidth > 0) setCanvasWidth(canvas.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [hasCanvas]);
  const selected = byId.get(selection ?? -1);
  const toggle = (id: number) => setSelection((previous) => previous === id ? null : id);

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
      const verified = plotGraph(buildGraph(fresh), term, threshold);
      if (!fresh.records.length || !verified.plotted.length ||
          (edges.length > 0 && verified.edges.length === 0)) {
        setExportStatus("revoked");
        void query.refetch();
        return;
      }
      const result = await renderPlot(verified, selection);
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
          <label>搜索人物<input type="search" value={term} onChange={(event) => {
            setTerm(event.currentTarget.value); setSelection(null);
          }} /></label>
          <label>最少共同出场<select value={threshold} onChange={(event) => setThreshold(Number(event.currentTarget.value))}>
            {[1, 2, 3, 5, 10].map((value) => <option value={value} key={value}>{value} 次</option>)}
          </select></label>
          <button type="button" onClick={() => setScale((value) => Math.min(2, value + .25))}>放大</button>
          <button type="button" onClick={() => setScale((value) => Math.max(.75, value - .25))}>缩小</button>
          <button type="button" disabled={!plotted.length || exportStatus === "working"} onClick={() => { void download(); }}>
            {exportStatus === "working" ? "正在核对公开关系…" : "下载 PNG"}
          </button>
          <button type="button" onClick={() => { setTerm(""); setThreshold(1); setScale(1); setSelection(null); }}>重置</button>
        </div>
        {exportStatus === "error" && <p role="alert">无法核对公开数据或生成图片，未下载。请重试。</p>}
        {exportStatus === "revoked" && <p role="alert">筛选范围内的公开图谱已失效，未下载。</p>}
        {query.isError ? <ErrorState title="图谱加载失败" onRetry={() => { void query.refetch(); }} />
          : !graph ? <LoadingState label="正在加载关系图谱" />
          : !plotted.length ? <EmptyState title="暂无匹配人物" />
          : <><div ref={canvasRef} className="people-graph-canvas" tabIndex={0} aria-label="图谱画布，可滚动">
            <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
              {edges.map(({ a, b, count }) => (
                <line key={a.id + ":" + b.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  strokeWidth={Math.min(9, 1 + count)} opacity={!selected || [a.id, b.id].includes(selected.id) ? 1 : .12} />
              ))}
              {plotted.map((node) => {
                const radius = 7 + Math.min(17, Math.sqrt(node.count) * 3);
                const labelAbove = canvasWidth < 400 && node.y < height / 2;
                const labelY = labelAbove ? node.y - radius - 5 : node.y + radius + 16;
                return <g key={node.id} onClick={() => toggle(node.id)} className={selected?.id === node.id ? "is-selected" : ""}>
                  <rect className="people-graph-hit" x={node.x - 22} y={node.y - 22} width={44} height={44} fill="transparent" />
                  <circle cx={node.x} cy={node.y} r={radius} />
                  <text x={node.x} y={labelY} textAnchor="middle">{node.name}</text>
                </g>;
              })}
            </svg>
          </div>
          <div aria-live="polite">
            {selected ? <>
              <h3>{selected.name} · 出场 {selected.count} 次</h3>
              {onPerson && <button type="button" onClick={() => { active.current?.abort(); onPerson(selected.id); }}>查看人物详情</button>}
              <ul>{edges.filter((edge) => edge.a.id === selected.id || edge.b.id === selected.id).map((edge) => {
                const other = edge.a.id === selected.id ? edge.b : edge.a;
                return <li key={other.id}>{other.name} · 共同出场 {edge.count} 次</li>;
              })}</ul>
              {!edges.some((edge) => [edge.a.id, edge.b.id].includes(selected.id)) && <p>当前筛选下没有共同出场。</p>}
            </> : <p>{plotted.length} 位人物，{edges.length} 条关系。选择人物查看详情。</p>}
          </div>
          <ul className="people-graph-nodes" aria-label="选择图谱人物">{plotted.map((node) => <li key={node.id}>
            <button type="button" aria-pressed={selected?.id === node.id} onClick={() => toggle(node.id)}>{node.name}（{node.count}）</button>
          </li>)}</ul></>}
      </div>
    </Dialog>
  );
}
