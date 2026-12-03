import { showRecordModal } from "../ui/modal.js?v=20261202-relations";

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
async function read(path) {
    const token = localStorage.getItem("site_token");
    const response = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error("栏目暂时无法加载，请稍后重试。");
    return response.json();
}
const card = (title, body, action) => `<article class="reading-card"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p>${action || ""}</article>`;
const button = (label, attr, id) => `<button type="button" ${attr}="${Number(id)}">${escapeHtml(label)}</button>`;

export async function renderReadingSection(view, host, isCurrent) {
    host.innerHTML = '<p>正在加载…</p>';
    try {
        if (view === "biographies") {
            const [items, people] = await Promise.all([read("/biographies"), read("/characters")]);
            if (!isCurrent()) return;
            const names = new Map(people.map(person => [person.id, person.name]));
            const published = items.filter(item => item.status === "published");
            host.innerHTML = `<section class="reading-section"><h1>列传</h1><p>选择人物，阅读其列传。</p><div class="reading-list">${published.map(item => card(names.get(item.character_id) || item.title, item.title, button("阅读列传", "data-biography", item.id))).join("") || "<p>暂无列传。</p>"}</div></section>`;
            host.querySelectorAll("[data-biography]").forEach(el => el.addEventListener("click", () => {
                const item = published.find(row => Number(row.id) === Number(el.dataset.biography));
                if (!item) return;
                host.innerHTML = `<section class="reading-section"><button type="button" data-back>返回列传目录</button>${card(item.title, item.body)}</section>`;
                host.querySelector("[data-back]").addEventListener("click", () => renderReadingSection(view, host, isCurrent));
            }));
        } else if (view === "committee") {
            const items = await read("/committee-history"); if (!isCurrent()) return;
            host.innerHTML = `<section class="reading-section"><h1>委员会史</h1>${items.filter(item => item.status === "published").map(item => card(item.title, [item.event_date, item.body, item.notes, item.commentary].filter(Boolean).join("\n\n"))).join("") || "<p>暂无委员会史。</p>"}</section>`;
        } else if (view === "timeline") {
            host.innerHTML = `<section class="reading-section"><h1>大事年表</h1><form data-filter><label>年份 <input name="year" type="number" min="1900" max="9999"></label><label>学期 <select name="semester"><option value="">全部</option>${["七上","七下","八上","八下","九上","九下"].map(x => `<option>${x}</option>`).join("")}</select></label><button>筛选</button></form><div data-items>正在加载…</div></section>`;
            const update = async () => { const form = host.querySelector("[data-filter]"); const params = new URLSearchParams([...new FormData(form)].filter(([, value]) => value)); const items = await read(`/timeline${params.size ? `?${params}` : ""}`); if (!isCurrent()) return; host.querySelector("[data-items]").innerHTML = items.map(item => card(item.title, `${item.event_date || ""}\n${item.summary || ""}`, item.source_type === "record" ? button("阅读史事", "data-record", item.source_id) : button("阅读委员会史", "data-committee", item.source_id))).join("") || "<p>暂无年表条目。</p>"; bindLinks(host, isCurrent); };
            host.querySelector("[data-filter]").addEventListener("submit", event => { event.preventDefault(); update().catch(() => { if (isCurrent()) host.querySelector("[data-items]").textContent = "年表暂时无法加载。"; }); }); await update();
        } else if (view === "topics") {
            const items = await read("/topics"); if (!isCurrent()) return;
            host.innerHTML = `<section class="reading-section"><h1>专题史</h1>${items.filter(item => item.status === "published").map(item => card(item.title, item.summary, button("查看专题", "data-topic", item.id))).join("") || "<p>暂无专题。</p>"}</section>`;
            host.querySelectorAll("[data-topic]").forEach(el => el.addEventListener("click", () => { const topic = items.find(x => Number(x.id) === Number(el.dataset.topic)); if (!topic) return; host.innerHTML = `<section class="reading-section"><button type="button" data-back>返回专题目录</button>${card(topic.title, topic.summary)}${(topic.records || []).map(record => card(record.title, record.date, button("阅读史事", "data-record", record.id))).join("") || "<p>暂无可阅读史事。</p>"}</section>`; host.querySelector("[data-back]").addEventListener("click", () => renderReadingSection(view, host, isCurrent)); bindLinks(host, isCurrent); }));
        }
    } catch { if (isCurrent()) host.innerHTML = '<p>栏目暂时无法加载，请稍后重试。</p>'; }
}
function bindLinks(host, isCurrent) {
    host.querySelectorAll("[data-record]").forEach(el => el.addEventListener("click", async () => { try { const record = await read(`/records/${Number(el.dataset.record)}`); if (isCurrent()) showRecordModal(record); } catch { el.textContent = "史事暂不可访问"; } }));
    host.querySelectorAll("[data-committee]").forEach(el => el.addEventListener("click", async () => { try { const item = await read(`/committee-history/${Number(el.dataset.committee)}`); if (isCurrent()) host.insertAdjacentHTML("beforeend", card(item.title, item.body)); } catch { el.textContent = "委员会史暂不可访问"; } }));
}
