import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSession } from "@/session/session-context";
import { confirmPublicComments } from "./comment-visibility";
import type { ArchiveDetail } from "./record-detail-data";
import "./archive-parity.css";

import { Input, Textarea } from "@/components/ui/controls";
import { Feather } from "lucide-react";

import { Button } from "@/components/ui/button";

type Note = { id: string; author: string; text: string; time: string };

export function LocalComments({ detail }: { detail: ArchiveDetail }) {
  const { snapshot } = useSession();
  const [scope, setScope] = useState<"checking" | "public" | "temporary">("checking");
  const knownRestricted = detail.record.access_level > 0 ||
    detail.versions.some((version) => version.access_level > 0);
  const authorScope = snapshot.identity?.id ?? "guest";
  const eligible = !knownRestricted && detail.versions.length > 0;
  useEffect(() => {
    if (!knownRestricted || snapshot.status === "restoring") return;
    // Retire only the current viewer's unclassified legacy key for this exact
    // confirmed restricted reader. Never sweep other records/accounts or delete
    // keys written after a positive anonymous check.
    try { localStorage.removeItem(`hs_comments_v2:${authorScope}:${detail.record.id}`); }
    catch { /* Storage may be inaccessible; its contents are never read here. */ }
  }, [authorScope, detail.record.id, knownRestricted, snapshot.status]);
  useEffect(() => {
    if (!eligible || snapshot.status === "restoring") return;
    const controller = new AbortController();
    void confirmPublicComments(detail, controller.signal).then((isPublic) => {
      if (!controller.signal.aborted) setScope(isPublic ? "public" : "temporary");
    });
    return () => controller.abort();
  }, [detail, eligible, snapshot.status]);

  if (snapshot.status === "restoring") return null;
  if (eligible && scope === "checking") return <p role="status">正在核对评注可见范围…</p>;
  // Unclassified v2 notes are not migrated from an unknown historical
  // visibility state. Proven public v3 notes are hidden, not overwritten,
  // whenever the reader is not independently verified public now.
  const key = eligible && scope === "public"
    ? `hs_comments_public_v3:${authorScope}:${detail.record.id}`
    : null;
  return <Notes key={key ?? "temporary"} storageKey={key} author={snapshot.identity?.username ?? ""}
    verify={(signal) => confirmPublicComments(detail, signal)} deny={() => setScope("temporary")} />;
}

function read(key: string): Note[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is Note => item !== null &&
      typeof item === "object" && typeof item.id === "string" && typeof item.author === "string" &&
      typeof item.text === "string" && typeof item.time === "string") : [];
  } catch { return []; }
}

function Notes({ storageKey, author, verify, deny }: {
  storageKey: string | null; author: string; verify: (signal: AbortSignal) => Promise<boolean>; deny: () => void;
}) {
  const [items, setItems] = useState<Note[]>(() => storageKey ? read(storageKey) : []);
  const [notice, setNotice] = useState("");

  const inFlight = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const clear = () => {
      if (document.visibilityState !== "hidden") return;
      inFlight.current?.abort();
      if (!storageKey) { setItems([]); formRef.current?.reset(); }
    };
    document.addEventListener("visibilitychange", clear);
    return () => {
      inFlight.current?.abort();
      document.removeEventListener("visibilitychange", clear);
    };
  }, [storageKey]);

  async function save(update: (previous: Note[]) => Note[]) {
    if (!storageKey) {
      setItems(update);
      setNotice("");
      return true;
    }
    if (inFlight.current) return false;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    try {
      const publicNow = await verify(controller.signal);
      if (controller.signal.aborted) return false;
      if (!publicNow) { deny(); return false; }
      const next = update(read(storageKey));
      localStorage.setItem(storageKey, JSON.stringify(next));
      setItems(next); setNotice(""); return true;
    } catch { setNotice("本机存储不可用，评注未保存。"); return false; }
    finally {
      if (inFlight.current === controller) { inFlight.current = null; setBusy(false); }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = String(data.get("note") ?? "").trim();
    const name = String(data.get("author") ?? "").trim();
    if (!text) { setNotice("请填写评注内容。"); return; }
    if (await save((previous) => [{ id: crypto.randomUUID(), text, author: name || "匿名", time: new Date().toISOString() }, ...previous])) {
      form.reset();
    }
  }

  return <section className="archive-notes archive-local-comments" aria-label="雁过留声">
    <h4><Feather size={16} aria-hidden="true" /> 雁过留声</h4>
    <p className="archive-local-comments__storage-note">{storageKey ? "公开史事的评注只保存在本机浏览器，并按当前账户分开；不会发送给他人。"
      : "此处仅提供临时评注。离开阅读页、切换账户或页面不再可见时清除，不会写入本机存储。"}</p>
    {storageKey && <p className="archive-local-comments__storage-note">旧版本机评注未迁入新版。这里不会读取或删除旧评注，你仍可添加新评注。</p>}
    <form ref={formRef} onSubmit={(event) => { void submit(event); }} className="archive-parity-comment-form">
      <label>署名 <Input name="author" defaultValue={author} maxLength={40} placeholder="匿名" /></label>
      <label>评注内容 <Textarea name="note" required maxLength={1200} rows={3} placeholder="留下你的评注…" /></label>
      <Button variant="unstyled" className="archive-parity-button" type="submit" disabled={busy}>留下评注</Button>
    </form>
    {notice && <p role="alert">{notice}</p>}
    {!items.length ? <p>暂无评注。</p> : <ul>{items.map((item) => <li key={item.id} className="archive-parity-result">
      <strong>{item.author}</strong>{" "}
      <time dateTime={item.time}>{new Date(item.time).toLocaleString("zh-CN")}</time>
      <p>{item.text}</p>
      <Button variant="unstyled" className="archive-parity-button" type="button" aria-label="删除此条本地评注"
        disabled={busy} onClick={() => { if (window.confirm("删除此条本地评注？")) void save((previous) => previous.filter(({ id }) => id !== item.id)); }}>删除</Button>
    </li>)}</ul>}
  </section>;
}
