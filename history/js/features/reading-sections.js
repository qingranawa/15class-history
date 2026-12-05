import { showRecordModal, showCharacterModal } from "../ui/modal.js?v=20261202-relations";
import { onModalOpen, closeModal, bindModalClose, safeCharacters } from "../core/common.js?v=20261120-frontend";
import { escapeHtml, formatCalendarDate } from "../utils.js?v=20261120-frontend";

let renderGeneration = 0;
let detailGeneration = 0;
let handlingHistory = false;
let readerContext;
let managedRecordId = null;
let managedRecord;
let managedCharacter = null;
let recordTransition = 0;
let historySync = 0;
const columns = ["七上", "七下", "八上", "八下", "九上", "九下"];
const label = value => escapeHtml(String(value ?? ""));

function ensureStyles() {
    if (document.getElementById("readingSectionsStyle")) return;
    const link = document.createElement("link");
    link.id = "readingSectionsStyle";
    link.rel = "stylesheet";
    link.href = "css/components/reading-sections.css";
    document.head.appendChild(link);
}

async function read(path) {
    const token = localStorage.getItem("site_token");
    const response = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
    if (!response.ok) throw new Error("栏目暂时无法加载，请稍后重试。");
    return response.json();
}

// Parse source text into DOM nodes; generated markup is never parsed as text.
function readingContent(value) {
    const input = String(value || "").replace(/\r\n?/g, "\n");
    const stack = [{ children: [] }];
    const tags = /\[(\/?)(b|l|=|poem)\]/g;
    let pos = 0, match;
    while ((match = tags.exec(input))) {
        stack[stack.length - 1].children.push(input.slice(pos, match.index));
        pos = tags.lastIndex;
        if (!match[1] && stack.length < 65) {
            stack.push({ tag: match[2], literal: match[0], children: [] });
        } else if (match[1] && stack.length > 1 && stack[stack.length - 1].tag === match[2]) {
            const node = stack.pop();
            stack[stack.length - 1].children.push(node);
        } else {
            stack[stack.length - 1].children.push(match[0]);
        }
    }
    stack[stack.length - 1].children.push(input.slice(pos));
    while (stack.length > 1) {
        const node = stack.pop();
        stack[stack.length - 1].children.push(node.literal, ...node.children);
    }

    const fragment = document.createDocumentFragment();
    function appendText(parent, text) {
        const syntax = /\[([^\]\n]+)\]\(([^)\n]*)\)|\*\*([^*\n]+)\*\*|`([^`\n]+)`|\n/g;
        let last = 0, token;
        while ((token = syntax.exec(text))) {
            parent.append(document.createTextNode(text.slice(last, token.index)));
            if (token[1] !== undefined) {
                let url;
                try {
                    if (/\s/.test(token[2])) throw new Error("invalid URL");
                    url = new URL(token[2]);
                    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error("invalid URL");
                } catch { url = null; }
                if (url) {
                    const link = document.createElement("a");
                    link.href = url.href;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    link.textContent = token[1];
                    parent.append(link);
                } else parent.append(document.createTextNode(token[0]));
            } else if (token[3] !== undefined || token[4] !== undefined) {
                const node = document.createElement(token[3] !== undefined ? "strong" : "code");
                node.textContent = token[3] ?? token[4];
                parent.append(node);
            } else parent.append(document.createElement("br"));
            last = syntax.lastIndex;
        }
        parent.append(document.createTextNode(text.slice(last)));
    }
    function appendChildren(parent, children) {
        for (const child of children) {
            if (typeof child === "string") { appendText(parent, child); continue; }
            const node = document.createElement(child.tag === "b" ? "strong" : child.tag === "l" ? "em" : "div");
            if (child.tag === "=") node.style.textAlign = "center";
            if (child.tag === "poem") node.className = "poem";
            appendChildren(node, child.children);
            parent.append(node);
        }
    }
    appendChildren(fragment, stack[0].children);
    return fragment;
}
function preview(value, limit = 180) { const text = String(value || "").replace(/\s+/g, " "); return label(limit === null ? text : text.slice(0, limit)); }
function cover(value) {
    if (!value) return '<span class="reading-topic-cover" aria-hidden="true">专题史</span>';
    try {
        const url = new URL(value, location.href);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("unsupported cover");
        return `<span class="reading-topic-cover"><img src="${label(url.href)}" alt="" loading="lazy"></span>`;
    } catch { return '<span class="reading-topic-cover" aria-hidden="true">专题史</span>'; }
}
function timelineCard(item, kind) {
    return `<li class="timeline-event"><span class="timeline-event-icon" aria-hidden="true"></span><button type="button" class="timeline-event-copy reading-timeline-card" data-open-kind="${kind}" data-open-id="${Number(item.id)}"><span class="timeline-event-thumbnail">${label(formatCalendarDate(item.event_date || item.date) || "日期未录")}</span>${item.source_label ? `<span class="reading-source">来源：${label(item.source_label)}</span>` : ""}<span class="timeline-title" role="heading" aria-level="2">${label(item.title)}</span><span class="content">${preview(item.summary || item.body || item.content, null)}</span><span class="read-more">${kind === "record" ? "阅读史事" : "阅读全文"} →</span></button></li>`;
}
function timelineYears(items) {
    const groups = new Map();
    for (const item of items) {
        const year = /^\d{4}/.exec(item.event_date || "")?.[0] || "日期未录";
        if (!groups.has(year)) groups.set(year, []);
        groups.get(year).push(item);
    }
    return [...groups].map(([year, rows]) => `<section class="reading-year" aria-label="${label(year)}${year === "日期未录" ? "" : "年"}"><h2>${label(year)}${year === "日期未录" ? "" : "年"}</h2><ul class="timeline reading-timeline">${rows.map(item => timelineCard({ ...item, id: item.source_id, source_label: item.source_type === "record" ? "史事" : "委员会史" }, item.source_type === "record" ? "record" : "committee")).join("")}</ul></section>`).join("");
}
// 根据实际裁切状态添加渐隐，短正文保持完整不透明。
const previewObservers = new Map();
function stopPreviews(container) {
    previewObservers.get(container)?.disconnect();
    previewObservers.delete(container);
}
function observePreviews(container) {
    stopPreviews(container);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(entries => {
        for (const { target } of entries) target.classList.toggle("is-truncated", target.scrollHeight > target.clientHeight + 1);
    });
    if (observer) previewObservers.set(container, observer);
    container.querySelectorAll(".reading-timeline-card .content").forEach(node => {
        node.classList.toggle("is-truncated", node.scrollHeight > node.clientHeight + 1);
        observer?.observe(node);
    });
}
export function disposeReadingSection() {
    for (const container of previewObservers.keys()) stopPreviews(container);
    renderGeneration += 1;
    detailGeneration += 1;
    historySync += 1;
    readerContext = null;
    closeHistoryReaders();
}
function historyURL(kind, id) {
    const url = new URL(location.href);
    if (kind) { url.searchParams.set("reading", kind); url.searchParams.set("readingId", String(id)); }
    else { url.searchParams.delete("reading"); url.searchParams.delete("readingId"); }
    url.searchParams.delete("readingRecord");
    url.searchParams.delete("readingPerson");
    return url;
}
function getReader() {
    let modal = document.getElementById("sectionReader");
    if (modal) return modal;
    modal = document.createElement("div"); modal.id = "sectionReader";
    modal.className = "history-modal record-reader hidden";
    modal.innerHTML = `<header class="record-reader__toolbar"><div class="record-reader__toolbar-inner"><button type="button" class="modal-close-btn record-reader__back">← 返回</button><span class="record-reader__label">班史阅读</span></div></header><div class="record-reader__scroll"><div class="record-reader__content" data-detail></div></div>`;
    document.body.appendChild(modal);
    bindModalClose(modal, "sectionReader", () => {
        detailGeneration += 1;
        if (!handlingHistory) historySync += 1;
        stopPreviews(modal.querySelector("[data-detail]"));
        if (!handlingHistory && new URL(location.href).searchParams.has("reading")) {
            if (history.state?.readingSectionEntry) history.back();
            else history.replaceState(null, "", historyURL(null));
        }
    });
    return modal;
}
function openSection(kind, id, data, push = true) {
    const modal = getReader();
    const detail = modal.querySelector("[data-detail]");
    stopPreviews(detail);
    const title = label(data.title || "无标题");
    if (kind === "topic") {
        detail.innerHTML = `<article class="detail-card"><h2>${title}</h2><div class="content" data-reading-body></div></article><h3>专题史事</h3><ul class="timeline reading-timeline">${(data.records || []).map(row => timelineCard(row, "record")).join("") || '<li class="error-state">暂无可阅读史事。</li>'}</ul>`;
        bindDetails(detail, () => !modal.classList.contains("hidden"));
    } else {
        detail.innerHTML = `<article class="detail-card"><h2>${title}</h2>${data.event_date ? `<p>${label(formatCalendarDate(data.event_date))}</p>` : ""}<div class="content" data-reading-body></div>${data.commentary ? '<div class="honorific" data-reading-commentary></div>' : ""}</article>${data.notes ? '<section class="notes-section"><h3>注释</h3><p data-reading-notes></p></section>' : ""}${Array.isArray(data.related_record_ids) && data.related_record_ids.length ? `<section class="related-chars-section"><h3>关联史事</h3><div data-related>正在加载…</div></section>` : ""}`;
        if (data.related_record_ids?.length) void loadRelated(detail, data.related_record_ids, kind, id);
    }
    detail.querySelector("[data-reading-body]").replaceChildren(readingContent(kind === "topic" ? data.summary : data.body));
    detail.querySelector("[data-reading-commentary]")?.replaceChildren(readingContent(data.commentary));
    detail.querySelector("[data-reading-notes]")?.replaceChildren(readingContent(data.notes));
    if (push) history.pushState({ readingSectionEntry: true }, "", historyURL(kind, id));
    modal.dataset.readingKind = kind;
    modal.dataset.readingId = String(id);
    modal.classList.remove("hidden"); onModalOpen("sectionReader");
    modal.querySelector(".record-reader__back").setAttribute("aria-label", "返回");
    modal.querySelector(".record-reader__scroll").scrollTop = 0;
    observePreviews(detail);
}
async function loadRelated(detail, ids, kind, id) {
    const container = detail.querySelector("[data-related]");
    try {
        const records = await Promise.all(ids.map(recordId => read(`/records/${Number(recordId)}`).catch(() => null)));
        const params = new URL(location.href).searchParams;
        if (!container?.isConnected || getReader().classList.contains("hidden") || params.get("reading") !== kind || Number(params.get("readingId")) !== Number(id)) return;
        container.innerHTML = records.filter(record => record && record.status === "approved").map(record => `<button type="button" class="character-card" data-open-kind="record" data-open-id="${Number(record.id)}">${label(record.title)}</button>`).join("") || "暂无可访问的关联史事。";
        bindDetails(container, () => !getReader().classList.contains("hidden"));
    } catch { /* Failed links never reveal inaccessible targets. */ }
}
function recordURL(id) {
    const url = new URL(location.href);
    if (id) url.searchParams.set("readingRecord", String(id));
    else url.searchParams.delete("readingRecord");
    url.searchParams.delete("readingPerson");
    return url;
}
function characterURL(name) {
    const url = new URL(location.href);
    if (name) url.searchParams.set("readingPerson", name);
    else url.searchParams.delete("readingPerson");
    return url;
}
function openManagedCharacter(character, push = true) {
    if (push) history.pushState({ readingPersonEntry: true }, "", characterURL(character.name));
    managedCharacter = character.name;
    showCharacterModal(character, {
        onClose: () => {
            managedCharacter = null;
            recordTransition += 1;
            if (handlingHistory) return;
            if (history.state?.readingPersonEntry) history.back();
            else history.replaceState(history.state, "", characterURL(null));
        },
        onRelatedRecord: async source => {
            const transition = ++recordTransition;
            try {
                const id = Number(source.id);
                if (!Number.isSafeInteger(id) || id <= 0) return;
                const target = await read(`/records/${id}`);
                if (transition !== recordTransition || managedCharacter !== character.name || target.status !== "approved") return;
                closeManagedCharacter();
                history.pushState({ readingRecordEntry: true }, "", recordURL(target.id));
                showManagedRecord(target);
            } catch { /* 保留当前人物阅读层。 */ }
        }
    });
}
function closeManagedCharacter() {
    if (managedCharacter === null) return;
    const previous = handlingHistory;
    handlingHistory = true;
    try { closeModal("characterModal"); }
    finally { handlingHistory = previous; }
}
function showManagedRecord(record) {
    managedRecordId = Number(record.id);
    managedRecord = record;
    showRecordModal(record, {
        onClose: () => {
            managedRecordId = null;
            managedRecord = null;
            if (handlingHistory) return;
            historySync += 1;
            if (history.state?.readingRecordEntry) history.back();
            else history.replaceState(history.state, "", recordURL(null));
        },
        onRelatedRecord: target => {
            if (target.status !== "approved" || Number(target.id) === managedRecordId) return;
            history.pushState({ readingRecordEntry: true }, "", recordURL(target.id));
            showManagedRecord(target);
        },
        onRelatedCharacter: character => openManagedCharacter(character)
    });
}
async function openRecord(id, current, trigger) {
    const marker = ++detailGeneration;
    const requestURL = location.href;
    const isCurrentRequest = () => marker === detailGeneration && current() && trigger.isConnected && location.href === requestURL;
    document.querySelectorAll(".reading-record-error").forEach(node => node.remove());
    try {
        const record = await read(`/records/${id}`);
        if (!isCurrentRequest()) return;
        if (record.status !== "approved") throw new Error("not published");
        trigger.focus({ preventScroll: true });
        history.pushState({ readingRecordEntry: true }, "", recordURL(id));
        showManagedRecord(record);
    } catch {
        if (!isCurrentRequest()) return;
        const message = document.createElement("p");
        message.className = "reading-record-error error-state";
        message.setAttribute("role", "status");
        message.textContent = "史事暂不可访问，请再次点击重试。";
        trigger.insertAdjacentElement("afterend", message);
    }
}
function bindDetails(container, current, lookup = {}) {
    container.querySelectorAll("[data-open-kind]").forEach(button => button.addEventListener("click", async () => {
        const kind = button.dataset.openKind, id = Number(button.dataset.openId);
        if (!Number.isSafeInteger(id) || id <= 0) return;
        if (kind === "record") return openRecord(id, current, button);
        const item = lookup[kind]?.find(row => Number(row.id) === id);
        if (item && current()) { button.focus({ preventScroll: true }); openSection(kind, id, item); }
    }));
}
function showError(host, view, current, message = "栏目暂时无法加载，请稍后重试。") {
    host.innerHTML = `<section class="reading-section"><p role="status">${label(message)}</p><button type="button" data-retry>重试</button></section>`;
    host.querySelector("[data-retry]").addEventListener("click", () => renderReadingSection(view, host, current));
}

export async function renderReadingSection(view, host, isCurrent) {
    ensureStyles();
    stopPreviews(host);
    const generation = ++renderGeneration;
    const current = () => generation === renderGeneration && isCurrent();
    readerContext = { view, host, isCurrent, current, lookup: null };
    host.innerHTML = '<section class="reading-section"><p role="status">正在加载…</p></section>';
    try {
        if (view === "biographies") {
            const [all, people, user] = await Promise.all([read("/biographies"), read("/characters"), window.siteAuth?.autoLogin().catch(() => null) || null]);
            if (!current()) return;
            const names = new Map(people.map(person => [Number(person.id), person.name]));
            const items = all.filter(item => item.status === "published").map(item => ({ ...item,
                personName: (item.character_id != null ? names.get(Number(item.character_id)) : null) || `未关联人物 · 列传 ${Number(item.id)}` }));
            host.innerHTML = `<section class="reading-section"><h1>列传</h1><p>选择人物，阅读其列传。</p>${user?.rosterVerified ? '<p><a class="reading-own-entry" href="editorial.html?tab=biography&amp;own=1">编辑本人列传</a></p>' : ""}<div class="reading-controls"><label>搜索人物 <input type="search" data-person-search placeholder="输入姓名"></label><label>排序 <select data-person-sort><option value="name">姓名</option><option value="title">列传标题</option></select></label></div><div class="characters-grid reading-people" data-people></div></section>`;
            const search = host.querySelector("[data-person-search]"), sort = host.querySelector("[data-person-sort]"), list = host.querySelector("[data-people]");
            const update = () => {
                const term = search.value.trim().toLocaleLowerCase();
                const visible = items.filter(item => `${item.personName} ${item.title}`.toLocaleLowerCase().includes(term)).sort((a, b) => String(sort.value === "title" ? a.title : a.personName).localeCompare(String(sort.value === "title" ? b.title : b.personName), "zh-CN"));
                list.innerHTML = visible.map(item => `<button type="button" class="character-card reading-person" data-open-kind="biography" data-open-id="${Number(item.id)}"><span class="char-name" role="heading" aria-level="2">${label(item.personName)}</span><span class="char-desc">${label(item.title)}</span><span class="char-desc">${preview(item.body)}</span><span class="read-more">阅读列传 →</span></button>`).join("") || '<p class="error-state">暂无匹配列传。</p>';
                bindDetails(list, current, { biography: items });
            };
            search.addEventListener("input", update); sort.addEventListener("change", update); update();
            await restoreDetail(view, { biography: items }, current);
        } else if (view === "committee") {
            const items = (await read("/committee-history")).filter(item => item.status === "published");
            if (!current()) return;
            items.sort((a, b) => String(a.event_date || "9999").localeCompare(String(b.event_date || "9999")));
            host.innerHTML = `<section class="reading-section"><h1>委员会史</h1><ul class="timeline reading-timeline">${items.map(item => timelineCard(item, "committee")).join("") || '<li class="error-state">暂无委员会史。</li>'}</ul></section>`;
            observePreviews(host);
            bindDetails(host, current, { committee: items }); await restoreDetail(view, { committee: items }, current);
        } else if (view === "timeline") {
            host.innerHTML = `<section class="reading-section"><h1>大事年表</h1><form class="reading-controls" data-filter><label>年份 <input name="year" type="number" min="1900" max="9999" inputmode="numeric"></label><label>学期 <select name="semester"><option value="">全部</option>${columns.map(x => `<option>${x}</option>`).join("")}</select></label><button type="submit">筛选</button><button type="reset">重置</button></form><div data-items role="status">正在加载…</div></section>`;
            let sequence = 0;
            const form = host.querySelector("[data-filter]");
            const update = async () => {
                const request = ++sequence, params = new URLSearchParams([...new FormData(form)].filter(([, value]) => value));
                try {
                    const [items, records, histories] = await Promise.all([read(`/timeline${params.size ? `?${params}` : ""}`), read("/records?status=approved"), read("/committee-history")]);
                    if (!current() || request !== sequence) return;
                    const allowedRecords = new Set(records.filter(row => row.status === "approved").map(row => Number(row.id)));
                    const allowedHistories = histories.filter(row => row.status === "published");
                    const historyIds = new Set(allowedHistories.map(row => Number(row.id)));
                    const visible = items.filter(item => item.source_type === "record" ? allowedRecords.has(Number(item.source_id)) : item.source_type === "committee_history" && historyIds.has(Number(item.source_id))).sort((a, b) => String(a.event_date || "9999").localeCompare(String(b.event_date || "9999")) || Number(a.display_order || 0) - Number(b.display_order || 0));
                    stopPreviews(host);
                    host.querySelector("[data-items]").innerHTML = timelineYears(visible) || '<p class="error-state">暂无年表条目。</p>';
                    observePreviews(host);
                    bindDetails(host.querySelector("[data-items]"), current, { committee: allowedHistories });
                    await restoreDetail(view, { committee: allowedHistories }, current);
                } catch { if (current() && request === sequence) { stopPreviews(host); const target = host.querySelector("[data-items]"); target.innerHTML = '<p>年表暂时无法加载。</p><button type="button" data-retry>重试</button>'; target.querySelector("[data-retry]").addEventListener("click", update); } }
            };
            form.addEventListener("submit", event => { event.preventDefault(); void update(); });
            form.addEventListener("reset", () => { setTimeout(() => void update(), 0); });
            await update();
        } else if (view === "topics") {
            const [all, records] = await Promise.all([read("/topics"), read("/records?status=approved")]);
            if (!current()) return;
            const allowed = new Map(records.filter(record => record.status === "approved").map(record => [Number(record.id), record]));
            const items = all.filter(item => item.status === "published").map(item => ({ ...item, records: (item.records || []).map(record => allowed.get(Number(record.id))).filter(Boolean) }));
            host.innerHTML = `<section class="reading-section"><h1>专题史</h1><div class="reading-topic-grid">${items.map(item => `<button type="button" class="character-card reading-topic" data-open-kind="topic" data-open-id="${Number(item.id)}">${cover(item.cover_image)}<span class="char-name" role="heading" aria-level="2">${label(item.title)}</span><span class="char-desc">${preview(item.summary)}</span><span class="char-desc">${item.records.length} 条可阅读史事</span><span class="read-more">查看专题 →</span></button>`).join("") || '<p class="error-state">暂无专题。</p>'}</div></section>`;
            bindDetails(host, current, { topic: items }); await restoreDetail(view, { topic: items }, current);
        }
    } catch { if (current()) showError(host, view, isCurrent); }
}
function closeHistoryReaders(section = true) {
    handlingHistory = true;
    try {
        closeManagedCharacter();
        if (managedRecordId !== null) closeModal("recordModal");
        if (section) closeModal("sectionReader");
    } finally { handlingHistory = false; }
}
async function restoreDetail(view, lookup, current) {
    if (!current()) return;
    readerContext.lookup = lookup;
    const sync = ++historySync;
    const params = new URL(location.href).searchParams;
    const kind = params.get("reading"), id = Number(params.get("readingId"));
    const recordId = Number(params.get("readingRecord"));
    const person = params.get("readingPerson");
    if (managedCharacter !== null && (managedCharacter !== person || managedRecordId !== recordId)) closeManagedCharacter();
    const item = lookup[kind]?.find(row => Number(row.id) === id);
    const validSection = item && ((view === "biographies" && kind === "biography") || (["committee", "timeline"].includes(view) && kind === "committee") || (view === "topics" && kind === "topic"));
    const modal = document.getElementById("sectionReader");
    const sameSection = validSection && modal && !modal.classList.contains("hidden") && modal.dataset.readingKind === kind && Number(modal.dataset.readingId) === id;
    const validRecord = Number.isSafeInteger(recordId) && recordId > 0 && (validSection || (!kind && view === "timeline"));
    if (managedRecordId !== null && (!validRecord || managedRecordId !== recordId || (kind && !sameSection))) closeHistoryReaders(false);
    if (validSection && !sameSection) {
        closeHistoryReaders();
        const trigger = readerContext.host.querySelector(`[data-open-kind="${kind}"][data-open-id="${id}"]`);
        trigger?.focus({ preventScroll: true });
        openSection(kind, id, item, false);
    } else if (!validSection && !validRecord) closeHistoryReaders();
    else if (!validSection && modal && !modal.classList.contains("hidden")) closeModal("sectionReader");
    if (validRecord && managedRecordId !== recordId) {
        try {
            const record = await read(`/records/${recordId}`);
            if (sync !== historySync || !current() || Number(new URL(location.href).searchParams.get("readingRecord")) !== recordId || record.status !== "approved") return;
            const container = validSection ? getReader() : readerContext.host;
            container.querySelector(`[data-open-kind="record"][data-open-id="${recordId}"]`)?.focus({ preventScroll: true });
            showManagedRecord(record);
        } catch { /* 无权访问或已撤回的史事不显示。 */ }
    }
    if (person && managedRecordId === recordId && managedCharacter !== person && managedRecord) {
        const character = safeCharacters.find(item => item.name === person);
        // 仅恢复当前史事实际显示的关联人物。
        const button = [...document.querySelectorAll("#modalRelatedGrid button")].find(node => node.querySelector(".char-name")?.textContent === person);
        if (character && button) { button.focus({ preventScroll: true }); openManagedCharacter(character, false); }
    }
}
window.addEventListener("popstate", () => {
    const params = new URL(location.href).searchParams;
    detailGeneration += 1;
    historySync += 1;
    recordTransition += 1;
    if (readerContext?.current() && params.get("view") === readerContext.view) {
        if (readerContext.lookup) void restoreDetail(readerContext.view, readerContext.lookup, readerContext.current);
    } else closeHistoryReaders();
});
