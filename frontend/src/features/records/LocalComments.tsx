import { useState, type FormEvent } from "react";
import { useSession } from "@/session/session-context";
import "./archive-parity.css";

type Note = { id: string; author: string; text: string; time: string };

export function LocalComments({ recordId }: { recordId: number }) {
  const { snapshot } = useSession();
  if (snapshot.status === "restoring") return null;
  const key = `hs_comments_v2:${snapshot.identity?.id ?? "guest"}:${recordId}`;
  return <Notes key={`${key}:${snapshot.epoch}`} storageKey={key} author={snapshot.identity?.username ?? ""} />;
}

function read(key: string): Note[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is Note => item !== null &&
      typeof item === "object" && typeof item.id === "string" && typeof item.author === "string" &&
      typeof item.text === "string" && typeof item.time === "string") : [];
  } catch { return []; }
}

function Notes({ storageKey, author }: { storageKey: string; author: string }) {
  const [items, setItems] = useState(() => read(storageKey));
  const [notice, setNotice] = useState("");

  function save(next: Note[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setItems(next); setNotice(""); return true;
    } catch { setNotice("本机存储不可用，评注未保存。"); return false; }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = String(data.get("note") ?? "").trim();
    const name = String(data.get("author") ?? "").trim();
    if (!text) { setNotice("请填写评注内容。"); return; }
    if (save([{ id: crypto.randomUUID(), text, author: name || "匿名", time: new Date().toISOString() }, ...read(storageKey)])) {
      form.reset();
    }
  }

  return <section className="archive-notes archive-local-comments" aria-label="雁过留声">
    <h4>🪶 雁过留声</h4>
    <p>评注只保存在本机浏览器，并按当前账户分开；不会发送给他人。</p>
    <form onSubmit={submit} className="archive-parity-comment-form">
      <label>署名 <input name="author" defaultValue={author} maxLength={40} placeholder="匿名" /></label>
      <label>评注内容 <textarea name="note" required maxLength={1200} rows={3} placeholder="留下你的评注…" /></label>
      <button className="archive-parity-button" type="submit">留下评注</button>
    </form>
    {notice && <p role="alert">{notice}</p>}
    {!items.length ? <p>暂无评注。</p> : <ul>{items.map((item) => <li key={item.id} className="archive-parity-result">
      <strong>{item.author}</strong>{" "}
      <time dateTime={item.time}>{new Date(item.time).toLocaleString("zh-CN")}</time>
      <p>{item.text}</p>
      <button className="archive-parity-button" type="button" aria-label="删除此条本地评注"
        onClick={() => { if (window.confirm("删除此条本地评注？")) save(read(storageKey).filter(({ id }) => id !== item.id)); }}>删除</button>
    </li>)}</ul>}
  </section>;
}
