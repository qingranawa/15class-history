function createEditorial(root, options = {}) {
const params = new URLSearchParams(location.search);
const embedded = options.admin || Boolean(window.editorialEmbedded);
const ownMode = !options.admin && Boolean(window.editorialOwnMode);
const token = options.token || (embedded ? localStorage.getItem("admin_token") : (localStorage.getItem("site_token") || localStorage.getItem("admin_token")));
const $ = selector => root.querySelector(selector);
const roleLevels = { user: 0, MaterialCollector: 1, DraftWriter: 2, Reviewer: 3, SupervisorGeneral: 4, DeputySupervisor: 4, Chairperson: 5, ExecutiveDeputyChair: 5 };
let currentUser;
let activeTab = options.tab || params.get("tab") || "committee";
let dirty = false;
let saving = false;
let loading = false;
let disposed = false;
const dirtyForms = new Set();
const markDirty = form => { if (form) { dirtyForms.add(form); dirty = true; } };
const clearDirty = form => { dirtyForms.delete(form); dirty = [...dirtyForms].some(item => item.isConnected); };
const handleEdit = event => {
  if (event.target.matches("[data-picker-search], [data-single-search]")) return;
  markDirty(event.target.closest("#editorForm, #bulkLevelForm, [data-user-level-card]"));
};
function confirmDiscard(form = null) {
  if (saving || loading || disposed) return false;
  return !(form ? dirtyForms.has(form) : dirty) || confirm("当前编辑尚未保存，确定放弃修改吗？");
}
function clearAllDirty() { dirtyForms.clear(); dirty = false; }
function resetPickerFilters(form) {
  form.querySelectorAll("[data-picker-search], [data-single-search]").forEach(input => { input.value = ""; });
  form.querySelectorAll("option").forEach(option => { option.hidden = false; });
}
function beginEdit(form, item, label) {
  if (!form || !item || !confirmDiscard(form)) return false;
  form.reset();
  resetPickerFilters(form);
  clearDirty(form);
  form.dataset.id = item.id;
  form.dataset.revision = item.revision;
  const state = form.querySelector("[data-edit-state]");
  if (state) { state.hidden = false; state.querySelector("[data-edit-label]").textContent = "正在编辑：" + label; }
  return true;
}
function lockSinglePicker(form, name, locked) {
  const select = form.elements.namedItem(name);
  const search = form.querySelector(`[data-single-search="${name}"]`);
  if (select) select.disabled = locked;
  if (search) search.disabled = locked;
  const hint = form.querySelector(`[data-immutable-hint="${name}"]`);
  if (hint) hint.hidden = !locked;
}

function bindNewEntry(form) {
  form?.querySelector("[data-new-entry]")?.addEventListener("click", () => {
    if (!confirmDiscard(form)) return;
    form.reset();
    if (form.elements.namedItem("recordId")) lockSinglePicker(form, "recordId", false);
    delete form.dataset.recordId;
    resetPickerFilters(form);
    form.querySelectorAll("[data-association-picker]").forEach(select => select._refreshPicked?.());
    delete form.dataset.id;
    delete form.dataset.revision;
    clearDirty(form);
    form.querySelector("[data-edit-state]").hidden = true;
    (form.elements.namedItem("title") || form.elements.namedItem("name"))?.focus();
  });
}
root.addEventListener("input", handleEdit);
root.addEventListener("change", handleEdit);
const pendingMutationKeys = new Map();

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function isEditorialMutation(path, method) {
  const route = path.split("?")[0];
  return (method === "POST" && /^\/(?:committee-history|topics|timeline|commemorations)$/.test(route)) ||
    (method === "POST" && /^\/(?:biographies\/me|records\/\d+\/(?:versions|relations))$/.test(route)) ||
    ((method === "PUT" || method === "POST") && /^\/(?:committee-history|topics|commemorations)\/\d+$/.test(route)) ||
    (method === "PUT" && /^\/biographies\/\d+$/.test(route)) ||
    (method === "PUT" && /^\/records\/\d+\/default-version$/.test(route)) ||
    ((method === "PUT" || method === "DELETE") && /^\/(?:record-versions|relations|timeline)\/\d+$/.test(route)) ||
    (method === "POST" && /^\/roster(?:\/\d+\/(?:revoke|character))?$/.test(route)) ||
    ((method === "PUT" || method === "DELETE") && /^\/users\/\d+(?:\/(?:role|access-level))?$/.test(route));
}

function settleMutationKey(signature, pending, completed) {
  pending.inFlight -= 1;
  if (completed && pending.inFlight === 0 && pendingMutationKeys.get(signature) === pending) pendingMutationKeys.delete(signature);
}

async function api(path, data, method = data ? "POST" : "GET", revision) {
  const body = data === undefined ? undefined : JSON.stringify(data);
  const headers = new Headers({ "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) });
  let mutation;
  if (isEditorialMutation(path, method)) {
    const signature = `${method}\n${path}\n${revision ?? ""}\n${body ?? ""}`;
    let pending = pendingMutationKeys.get(signature);
    if (!pending) {
      pending = { key: crypto.randomUUID(), inFlight: 0 };
      pendingMutationKeys.set(signature, pending);
    }
    pending.inFlight += 1;
    headers.set("Idempotency-Key", pending.key);
    if (revision !== undefined) headers.set("If-Match", `"${revision}"`);
    mutation = { signature, pending };
  }
  let response;
  let result;
  try {
    response = await fetch(`/api${path}`, { method, headers, ...(body !== undefined ? { body } : {}) });
    result = await response.json();
  } catch (error) {
    if (mutation) settleMutationKey(mutation.signature, mutation.pending, false);
    throw error;
  }
  if (mutation) settleMutationKey(mutation.signature, mutation.pending, true);
  if (!response.ok) throw new Error(result.error || "请求失败");
  return result;
}

function notice(message, kind = "") {
  const node = $("#notice");
  node.textContent = message;
  node.tabIndex = -1;
  node.className = `notice ${kind}`;
}

function manager() { return !ownMode && (roleLevels[currentUser?.role] || 0) >= roleLevels.DraftWriter; }

const tabs = [
  ["committee", "委员会史", 0], ["biography", "本人列传", 0], ["timeline", "大事年表", 0],
  ["versions", "阅读版本与关联", 0], ["topics", "专题史", 0], ["commemorations", "纪念日", 0],
  ["roster", "班级名册", 4], ["access", "访问等级", 4],
];

function drawTabs() {
  const allowed = tabs.filter(([id, , minimumRole]) => (ownMode || !manager()) ? id === "biography" : (roleLevels[currentUser?.role] || 0) >= minimumRole);
  if (!allowed.some(([id]) => id === activeTab)) activeTab = allowed[0]?.[0] || "biography";
  const nav = $("#tabs");
  if (ownMode) { nav.hidden = true; nav.replaceChildren(); return; }
  const focusedId = document.activeElement?.closest("#tabs [data-tab]")?.dataset.tab;
  const buttons = [...nav.querySelectorAll("button[data-tab]")];
  if (buttons.map(button => button.dataset.tab).join(",") !== allowed.map(([id]) => id).join(",")) {
    nav.innerHTML = allowed.map(([id, label]) => `<button type="button" data-tab="${id}">${label}</button>`).join("");
    if (focusedId) nav.querySelector(`[data-tab="${focusedId}"]`)?.focus();
  }
  nav.querySelectorAll("button[data-tab]").forEach(button => {
    if (activeTab === button.dataset.tab) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
    if (button.dataset.bound === "true") return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => {
    if (!confirmDiscard()) return;
    clearAllDirty();
    activeTab = button.dataset.tab;
    notice("");
    drawTabs();
    render();
    });
  });
}

function card(title, description, actions = "", previewBody = null) {
  return `<article class="card"><h3>${esc(title)}</h3><p${previewBody !== null ? ' class="editorial-card__meta"' : ""}>${esc(description)}</p>${previewBody !== null ? `<p class="editorial-card__preview">${esc(previewBody)}</p>` : ""}${actions ? `<div class="card-actions">${actions}</div>` : ""}</article>`;
}

function formPanel(title, fields, submitLabel = "保存", newEntry = false) {
  return `<section class="panel">${title ? `<h2>${title}</h2>` : ""}<form id="editorForm"><div class="edit-state" data-edit-state hidden><span data-edit-label role="status"></span>${newEntry ? '<button type="button" data-new-entry>新建条目</button>' : ""}</div>${fields}<button class="primary" type="submit">${submitLabel}</button></form></section>`;
}

function field(label, name, value = "", type = "text", placeholder = "") {
  const input = type === "textarea"
    ? `<textarea name="${name}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" />`;
  return `<label>${label}${input}</label>`;
}

function levelSelect(value = 0) {
  return `<label>访问等级<select name="accessLevel">${[0, 1, 2, 3, 4, 5].map(level => `<option value="${level}" ${Number(value) === level ? "selected" : ""}>Lv.${level}</option>`).join("")}</select></label>`;
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function csvIds(value) {
  return String(value || "").split(",").filter(value => value.trim()).map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
}

function associationPicker(label, name, items, kind = "records") {
  const sorted = [...items].sort((left, right) =>
    String(left.title || left.name || "").localeCompare(String(right.title || right.name || ""), "zh-CN") ||
    String(left.date || "").localeCompare(String(right.date || "")) || Number(left.id) - Number(right.id));
  const options = sorted.map(item => {
    const detail = kind === "records" ? ` · ${item.date || "日期未录"}` : "";
    return `<option value="${Number(item.id)}">${esc(item.title || item.name)}${esc(detail)}</option>`;
  }).join("");
  return `<div class="association-picker"><label>${esc(label)}<input type="search" data-picker-search="${esc(name)}" placeholder="搜索${esc(label)}" /></label><select data-association-picker="${esc(name)}" aria-label="${esc(label)}（可多选）" multiple size="5">${options}</select><input type="hidden" name="${esc(name)}" value="" /><div data-picked="${esc(name)}" class="selected-associations" aria-live="polite"></div><span class="hint">仅列出当前账户可访问的内容；可多选或移除。</span></div>`;
}

function singlePicker(label, name, items, value = "") {
  return `<label>${esc(label)}<input type="search" data-single-search="${esc(name)}" placeholder="搜索${esc(label)}" /><select name="${esc(name)}"><option value="">请选择</option>${items.map(item => `<option value="${Number(item.id)}" ${Number(value) === Number(item.id) ? "selected" : ""}>${esc(item.title || item.name)}${item.date ? ` · ${esc(item.date)}` : ""}</option>`).join("")}</select></label>`;
}

function bindAssociationPickers(form = $("#editorForm")) {
  if (!form) return;
  form.querySelectorAll("[data-association-picker]").forEach(select => {
    const name = select.dataset.associationPicker;
    const input = form.elements.namedItem(name);
    if (!input) return;
    const preview = form.querySelector(`[data-picked="${name}"]`);
    const refresh = () => {
      const selected = [...select.selectedOptions];
      const selectedIds = new Set(selected.map(option => option.value));
      select._order = (select._order || []).filter(id => selectedIds.has(id));
      for (const option of selected) if (!select._order.includes(option.value)) select._order.push(option.value);
      input.value = select._order.join(",");
      select.dataset.mode = "picker";
      const ordered = select._order.map(id => selected.find(option => option.value === id));
      preview.replaceChildren(...ordered.map((option, index) => {
        const chip = document.createElement("button"); chip.type = "button"; chip.textContent = `${option.textContent} ×`;
        chip.setAttribute("aria-label", `移除 ${option.textContent}`);
        chip.addEventListener("click", () => { option.selected = false; refresh(); markDirty(form); });
        if (name !== "recordIds") return chip;
        const group = document.createElement("span");
        group.append(chip);
        for (const [direction, label] of [[-1, "上移"], [1, "下移"]]) {
          const move = document.createElement("button");
          move.type = "button"; move.textContent = label;
          move.setAttribute("aria-label", `${label} ${option.textContent}`);
          move.disabled = index + direction < 0 || index + direction >= ordered.length;
          move.addEventListener("click", () => {
            [select._order[index], select._order[index + direction]] = [select._order[index + direction], select._order[index]];
            refresh(); markDirty(form);
            preview.querySelectorAll(`button[aria-label]`).forEach(button => { if (button.getAttribute("aria-label") === `${label} ${option.textContent}`) button.focus(); });
          });
          group.append(move);
        }
        return group;
      }));
    };
    select.addEventListener("change", refresh);
    select._refreshPicked = refresh;
    form.querySelector(`[data-picker-search="${name}"]`)?.addEventListener("input", event => {
      const term = event.target.value.trim().toLocaleLowerCase();
      for (const option of select.options) option.hidden = !option.textContent.toLocaleLowerCase().includes(term);
    });
  });
  form.querySelectorAll("[data-single-search]").forEach(input => input.addEventListener("input", () => {
    const select = form.elements.namedItem(input.dataset.singleSearch);
    const term = input.value.trim().toLocaleLowerCase();
    for (const option of select.options) option.hidden = Boolean(option.value) && !option.textContent.toLocaleLowerCase().includes(term);
  }));
}

function setAssociationValue(form, name, value) {
  const ids = Array.isArray(value) ? value.map(String) : csvIds(value).map(String);
  const input = form.elements.namedItem(name);
  const select = form.querySelector(`[data-association-picker="${name}"]`);
  if (input) input.value = ids.join(",");
  if (select) {
    const selected = new Set(ids);
    select._order = [...ids];
    for (const option of select.options) option.selected = selected.has(option.value);
    select._refreshPicked?.();
  }
}

function associationIds(values, form, name) {
  const select = form.querySelector(`[data-association-picker="${name}"]`);
  if (select?.dataset.mode === "picker") {
    return csvIds(form.elements.namedItem(name).value);
  }
  return csvIds(values[name]);
}

// 所有编辑提交共享锁，失败保留表单和未保存状态。
async function withSave(form, operation) {
  if (saving || loading || disposed) return;
  const workspace = $("#workspace");
  const focused = document.activeElement;
  saving = true;
  workspace.inert = true;
  workspace.setAttribute("aria-busy", "true");
  notice("正在保存…");
  try { await operation(); }
  catch (error) { notice(error.message, "error"); }
  finally {
    saving = false;
    workspace.inert = false;
    workspace.removeAttribute("aria-busy");
    if (!disposed) {
      if (focused?.isConnected) focused.focus({ preventScroll: true });
      else $("#notice")?.focus({ preventScroll: true });
      $("#notice")?.scrollIntoView({ block: "nearest" });
    }
  }
}
function bindForm(save) {
  bindNewEntry($("#editorForm"));
  $("#editorForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formData(form);
    await withSave(form, async () => {
      await save(values);
      clearDirty(form);
      const refreshed = await render();
      notice(refreshed ? "已保存" : "已保存，但页面刷新失败，请重新加载。", refreshed ? "success" : "error");
    });
  });
}

async function renderCommittee() {
  const [items, records, people] = manager()
    ? await Promise.all([api("/committee-history"), api("/records"), api("/characters")])
    : [await api("/committee-history"), [], []];
  const rows = items.map(item => card(`${item.event_date || "未定日期"} · ${item.title}`,
    manager() ? `${item.status} · Lv.${item.access_level}` : `${item.status} · Lv.${item.access_level}\n${item.body}`,
    manager() ? `<button type="button" data-edit="${item.id}">编辑</button>` : "", manager() ? item.body : null)).join("") || `<p class="empty">暂无委员会史。</p>`;
  const main = `<section class="panel"><h1>委员会史</h1><div class="list">${rows}</div></section>`;
  const fields = `${field("标题", "title")}${field("日期", "eventDate", "", "date")}${field("正文", "body", "", "textarea")}${field("注释", "notes", "", "textarea")}${field("评语", "commentary", "", "textarea")}${associationPicker("关联史事", "relatedRecordIds", records)}${associationPicker("关联人物", "relatedCharacterIds", people, "characters")}${levelSelect()}<label>发布状态<select name="status"><option value="draft">草稿</option><option value="published">发布</option><option value="withdrawn">撤回</option></select></label>`;
  $("#workspace").innerHTML = main + (manager() ? formPanel("新增 / 编辑委员会史", fields, "保存", true) : "");
  bindAssociationPickers();
  $("#workspace").querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click", async () => {
    const item = items.find(row => row.id === Number(button.dataset.edit));
    const form = $("#editorForm");
    if (!beginEdit(form, item, item?.title)) return;
    for (const [key, value] of Object.entries({ ...item, eventDate: item.event_date,
      relatedRecordIds: (item.related_record_ids || []).join(","),
      relatedCharacterIds: (item.related_character_ids || []).join(","), accessLevel: item.access_level })) {
      const node = form.elements.namedItem(key);
      if (node) node.value = value ?? "";
    }
    setAssociationValue(form, "relatedRecordIds", item.related_record_ids || []);
    setAssociationValue(form, "relatedCharacterIds", item.related_character_ids || []);
    form.elements.namedItem("title")?.focus();
  }));
  bindForm(async values => {
    values.accessLevel = Number(values.accessLevel);
    values.relatedRecordIds = associationIds(values, $("#editorForm"), "relatedRecordIds");
    values.relatedCharacterIds = associationIds(values, $("#editorForm"), "relatedCharacterIds");
    const form = $("#editorForm");
    const id = form.dataset.id;
    await api(`/committee-history${id ? `/${id}` : ""}`, values, id ? "PUT" : "POST", id ? Number(form.dataset.revision) : undefined);
    form.reset();
    delete form.dataset.id;
    delete form.dataset.revision;
  });
}

async function renderBiography() {
  if (!token) {
    $("#workspace").innerHTML = `<section class="panel"><h1>本人列传</h1><p class="hint">请先 <a href="login.html">登录</a>。完成班级身份认证后，可创建并维护本人列传。</p></section>`;
    return;
  }
  const [items, records] = await Promise.all([
    manager() ? api("/biographies") : api("/biographies/me").then(value => [value].filter(Boolean)),
    api("/records"),
  ]);
  const item = manager() ? null : items[0];
  const rows = manager() ? items.map(row => card(row.title, `${row.status} · Lv.${row.access_level}${row.identity_issue ? " · 人物归属待核对" : ""}`,
    `<button type="button" data-edit="${row.id}">编辑</button><button type="button" data-revisions="${row.id}">查看修订历史</button>${row.identity_issue && !row.person_name && roleLevels[currentUser.role] >= 4 ? `<button type="button" data-clear-orphan="${Number(row.id)}" data-revision="${Number(row.revision)}">解除失效关联</button>` : ""}`, row.body)).join("") : "";
  const fields = `${field("列传标题", "title", item?.title || "列传")}${field("正文", "body", item?.body || "", "textarea")}${associationPicker("关联史事", "relatedRecordIds", records)}${manager() ? `${levelSelect(item?.access_level || 0)}<label>状态<select name="status"><option value="published">发布</option><option value="hidden">隐藏</option><option value="withdrawn">撤回</option></select></label>` : ""}`;
  const revisionsButton = !manager() && item ? '<button type="button" id="showMyBiographyRevisions">查看修订历史</button>' : "";
  if (ownMode) {
    $("#workspace").innerHTML = `<header class="own-biography__header"><a class="own-biography__back" href="account.html"><span aria-hidden="true">←</span> 返回账户</a><div class="own-biography__title"><h1>本人列传</h1>${revisionsButton}</div><p class="hint">创建后发布；编辑保留当前发布状态，委员会修改保留独立修订记录。</p></header>${formPanel("", fields, item ? "保存列传" : "发布列传")}<div id="biographyRevisions"></div>`;
  } else {
    $("#workspace").innerHTML = `<section class="panel"><h1>${manager() ? "列传管理" : "本人列传"}</h1><p class="hint">已认证用户创建列传后发布；编辑保留当前发布状态。委员会修改保留独立修订记录。</p><div class="list">${rows}</div>${revisionsButton}</section>${formPanel(manager() ? "编辑列传" : item ? "列传正文" : "创建列传", fields)}<div id="biographyRevisions"></div>`;
  }
  bindAssociationPickers();
  setAssociationValue($("#editorForm"), "relatedRecordIds", item?.related_record_ids || []);
  let revisionRequest = 0;
  const showRevisions = async id => {
    const host = $("#biographyRevisions");
    const request = ++revisionRequest;
    const current = () => !disposed && host.isConnected && request === revisionRequest;
    host.innerHTML = '<section class="panel"><h2 tabindex="-1">列传修订历史</h2><p role="status">正在加载修订历史…</p></section>';
    host.setAttribute("aria-busy", "true");
    host.querySelector("h2").focus();
    try {
      const revisions = await api(`/biographies/${id}/revisions`);
      if (!current()) return;
      const historyRows = revisions.map(revision => {
        let snapshot;
        try { snapshot = JSON.parse(revision.snapshot); } catch { snapshot = { body: revision.snapshot }; }
        const editor = revision.editor_name || (revision.editor_kind === "committee" ? "委员会" : "本人");
        return card(`${revision.created_at || "修订"} · ${editor}`, `${snapshot.title || ""}\n${snapshot.body || ""}`);
      }).join("") || `<p class="empty">暂无修订记录。</p>`;
      host.querySelector("section").innerHTML = `<h2 tabindex="-1">列传修订历史</h2><div class="list">${historyRows}</div>`;
    } catch (error) {
      if (current()) host.querySelector("section").innerHTML = `<h2 tabindex="-1">列传修订历史</h2><p class="error" role="alert">${esc(error.message)}</p><button type="button" data-retry-revisions>重试</button>`;
      if (current()) host.querySelector("[data-retry-revisions]")?.addEventListener("click", () => showRevisions(id));
    } finally {
      if (current()) {
        host.removeAttribute("aria-busy");
        if (document.activeElement === document.body || host.contains(document.activeElement)) host.querySelector("h2")?.focus();
      }
    }
  };
  $("#showMyBiographyRevisions")?.addEventListener("click", () => showRevisions(item.id));
  $("#workspace").querySelectorAll("[data-clear-orphan]").forEach(button => button.addEventListener("click", async () => {
    if (saving || loading || !confirm("已核对该列传的身份失效，需要解除旧人物关联？")) return;
    await withSave(null, async () => {
      await api(`/biographies/${button.dataset.clearOrphan}`, { characterId: null }, "PUT", Number(button.dataset.revision));
      clearAllDirty();
      const refreshed = await render();
      notice(refreshed ? "失效关联已解除" : "关联已解除，但列表刷新失败。", refreshed ? "success" : "error");
    });
  }));
  $("#workspace").querySelectorAll("[data-revisions]").forEach(button =>
    button.addEventListener("click", () => showRevisions(Number(button.dataset.revisions))));
  $("#workspace").querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click", () => {
    const row = items.find(value => value.id === Number(button.dataset.edit));
    const form = $("#editorForm");
    if (!beginEdit(form, row, row?.title)) return;
    for (const [key, value] of Object.entries({ title: row.title, body: row.body, relatedRecordIds: row.related_record_ids.join(","),
      characterId: row.character_id || "", accessLevel: row.access_level, status: row.status })) {
      if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value ?? "";
    }
    setAssociationValue(form, "relatedRecordIds", row.related_record_ids || []);
    form.elements.namedItem("title")?.focus();
  }));
  bindForm(async values => {
    values.relatedRecordIds = associationIds(values, $("#editorForm"), "relatedRecordIds");
    if (values.characterId !== undefined) values.characterId = values.characterId ? Number(values.characterId) : null;
    if (manager()) values.accessLevel = Number(values.accessLevel);
    const form = $("#editorForm");
    const id = form.dataset.id || item?.id;
    await api(manager() ? `/biographies/${id}` : (item ? `/biographies/${item.id}` : "/biographies/me"), values,
      manager() || item ? "PUT" : "POST", manager() || item ? Number(form.dataset.revision || item?.revision) : undefined);
    delete form.dataset.id;
    delete form.dataset.revision;
  });
}

async function renderTimeline() {
  const query = new URLSearchParams(location.search);
  const year = query.get("year") || "";
  const semester = query.get("semester") || "";
  const source = query.get("source") || "";
  const suffix = year || semester || source ? `?${new URLSearchParams({ ...(year ? { year } : {}), ...(semester ? { semester } : {}), ...(source ? { source } : {}) })}` : "";
  const items = await api(`/timeline${suffix}`);
  const allItems = suffix ? await api("/timeline") : items;
  const [records, committee] = manager() ? await Promise.all([api("/records"), api("/committee-history")]) : [[], []];
  const rows = items.map(item => card(`${item.event_date || "日期未录"} · ${item.title}`,
    `${item.source_type === "record" ? "史事" : "委员会史"} · 重要程度 ${item.importance}\n${item.summary}`,
    manager() ? `<button type="button" data-delete-timeline="${item.id}" data-revision="${item.revision}">移除年表条目</button>` : "")).join("") || `<p class="empty">暂无年表条目。</p>`;
  const fields = `<label>来源类型<select name="sourceType"><option value="record">史事</option><option value="committee_history">委员会史</option></select></label>${singlePicker("来源", "sourceId", records)}${field("摘要", "summary", "", "textarea")}${field("重要程度（0–5）", "importance", 0, "number")}${field("排序", "displayOrder", 0, "number")}`;
  const filters = `<form id="timelineFilter" class="toolbar">${field("年份", "year", year, "number", "例如 2026")}<label>学期<select name="semester"><option value="">全部学期</option>${["七上", "七下", "八上", "八下", "九上", "九下"].map(value => `<option value="${value}" ${value === semester ? "selected" : ""}>${value}</option>`).join("")}</select></label><label>来源<select name="source"><option value="">全部来源</option><option value="record" ${source === "record" ? "selected" : ""}>史事</option><option value="committee_history" ${source === "committee_history" ? "selected" : ""}>委员会史</option></select></label><button type="submit">筛选</button><button type="button" id="clearTimelineFilter">清除</button></form>`;
  const termHint = source !== "record" && semester && !["七上", "七下", "八上"].includes(semester) ? '<p class="hint">该学期日期尚未确认，委员会史暂不参与筛选。</p>' : "";
  $("#workspace").innerHTML = `<section class="panel"><h1>大事年表</h1>${filters}${termHint}<div class="list">${rows}</div></section>${manager() ? formPanel("添加 / 更新年表来源", fields) : ""}`;
  if (manager()) {
    const form = $("#editorForm");
    bindAssociationPickers(form);
    form.elements.sourceType.addEventListener("change", () => {
      const sources = form.elements.sourceType.value === "record" ? records : committee;
      form.elements.sourceId.innerHTML = `<option value="">请选择</option>${sources.map(item => `<option value="${Number(item.id)}">${esc(item.title)}</option>`).join("")}`;
      form.querySelector('[data-single-search="sourceId"]').value = "";
    });
  }
  $("#workspace").querySelectorAll("[data-delete-timeline]").forEach(button => button.addEventListener("click", async () => {
    if (saving || loading || !confirm(dirty ? "移除年表条目并放弃当前未保存的编辑？来源史事不会删除。" : "移除这条年表条目？来源史事不会删除。")) return;
    await withSave(null, async () => {
      await api(`/timeline/${button.dataset.deleteTimeline}`, {}, "DELETE", Number(button.dataset.revision));
      clearAllDirty();
      const refreshed = await render();
      notice(refreshed ? "年表条目已移除，来源史事保留" : "年表条目已移除，但列表刷新失败。", refreshed ? "success" : "error");
    });
  }));
  $("#timelineFilter").addEventListener("submit", event => {
    event.preventDefault();
    if (!confirmDiscard()) return;
    clearAllDirty();
    const values = formData(event.currentTarget);
    const params = new URLSearchParams();
    if (values.year) params.set("year", values.year);
    if (values.semester) params.set("semester", values.semester);
    if (values.source) params.set("source", values.source);
    const destination = new URL(location.href);
    for (const key of ["year", "semester", "source"]) destination.searchParams.delete(key);
    for (const [key, value] of params) destination.searchParams.set(key, value);
    history.replaceState(null, "", destination);
    void render();
  });
  $("#clearTimelineFilter").addEventListener("click", () => {
    if (!confirmDiscard()) return;
    clearAllDirty();
    const url = new URL(location.href);
    url.searchParams.delete("year");
    url.searchParams.delete("semester");
    url.searchParams.delete("source");
    history.replaceState(null, "", url);
    void render();
  });
  bindForm(async values => {
    values.sourceId = Number(values.sourceId);
    values.importance = Number(values.importance);
    values.displayOrder = Number(values.displayOrder);
    const existing = allItems.find(item => item.source_type === values.sourceType && item.source_id === values.sourceId);
    await api("/timeline", values, "POST", existing?.revision ?? 0);
  });
}

async function renderVersions() {
  const records = await api("/records");
  const fields = `${singlePicker("史事", "recordId", records)}<p class="hint" data-immutable-hint="recordId" hidden>所属史事在创建后不可修改。</p>${field("阅读版本", "name", "原文")}${field("正文", "body", "", "textarea")}${field("注释", "notes", "", "textarea")}${field("评语", "commentary", "", "textarea")}${field("访问等级", "accessLevel", 0, "number")}${field("排序", "sortOrder", 0, "number")}<label>状态<select name="status"><option value="published">发布</option><option value="draft">草稿</option><option value="withdrawn">撤回</option></select></label>`;
  const relationFields = `${singlePicker("来源史事", "relationSource", records)}${singlePicker("关联史事", "targetRecordId", records)}<label>关联类型（可自定义）<input name="relationType" value="前因" list="relationTypePresets" /><datalist id="relationTypePresets"><option value="前因"></option><option value="后果"></option><option value="人物关联"></option><option value="地点关联"></option><option value="同期事件"></option></datalist></label>`;
  $("#workspace").innerHTML = `<section class="panel"><h1>阅读版本与结构化关联</h1><p class="hint">版本等级不得比母史事更公开。查询版本时，仅返回当前用户可访问的正文。关联目标也由服务端逐条校验。</p><form id="readVersions">${singlePicker("史事", "recordId", records)}<button type="submit">查看版本与关联</button></form><div id="relatedList" class="list"></div></section>${manager() ? formPanel("添加阅读版本", fields, "保存", true) + formPanel("建立史事关联", relationFields) : ""}`;
  $("#workspace").querySelectorAll("form").forEach(form => bindAssociationPickers(form));
  let activeRecordId = null;
  let requestedRecordId = null;
  let loadedVersions = [];
  let loadedRelations = [];
  const renderRelated = () => {
    const versions = loadedVersions.map(row => card(`${row.name}${row.is_default ? " · 默认阅读版本" : ""} · 顺序 ${row.sort_order}`, `Lv.${row.access_level} · ${row.status}\n${row.body}`,
      manager() ? `<button type="button" data-edit-version="${row.id}">编辑版本</button>${row.status === "published" && !row.is_default ? `<button type="button" data-default-version="${row.id}">设为默认</button>` : ""}<button type="button" data-delete-version="${row.id}" ${row.is_original ? "disabled" : ""}>删除版本</button>` : "")).join("");
    const relations = loadedRelations.map(row => card(`${row.relation_type} · ${row.title}`,
      row.date || "日期未录",
      manager() ? `<button type="button" data-unlink-relation="${row.id}">解除关联</button>` : "")).join("");
    $("#relatedList").innerHTML = versions + relations || `<p class="empty">没有可访问的阅读版本或关联。</p>`;
  };
  let relatedRequest = 0;
  const relatedHost = $("#relatedList");
  const loadRelated = async recordId => {
    const request = ++relatedRequest;
    requestedRecordId = recordId;
    activeRecordId = null;
    loadedVersions = [];
    loadedRelations = [];
    relatedHost.setAttribute("aria-busy", "true");
    relatedHost.innerHTML = '<p role="status">正在加载版本与关联…</p>';
    try {
      const [versions, relations] = await Promise.all([api(`/records/${recordId}/versions`), api(`/records/${recordId}/relations`)]);
      if (disposed || !relatedHost.isConnected || request !== relatedRequest) return;
      activeRecordId = recordId;
      loadedVersions = versions;
      loadedRelations = relations;
      renderRelated();
    } catch (error) {
      if (disposed || !relatedHost.isConnected || request !== relatedRequest) return;
      relatedHost.innerHTML = '<p class="error">列表加载失败，请重新查询。</p>';
      throw error;
    } finally {
      if (request === relatedRequest) relatedHost.removeAttribute("aria-busy");
    }
  };
  $("#readVersions").addEventListener("submit", async event => {
    event.preventDefault();
    const id = Number(new FormData(event.currentTarget).get("recordId"));
    if (!id || saving || loading) return;
    try { await loadRelated(id); }
    catch (error) { notice(error.message, "error"); }
  });
  const forms = $("#workspace").querySelectorAll("#editorForm");
  $("#relatedList").addEventListener("click", async event => {
    const editButton = event.target.closest("[data-edit-version]");
    const defaultButton = event.target.closest("[data-default-version]");
    const deleteButton = event.target.closest("[data-delete-version]");
    const unlinkButton = event.target.closest("[data-unlink-relation]");
    if (editButton) {
      const row = loadedVersions.find(version => version.id === Number(editButton.dataset.editVersion));
      const form = forms[0];
      if (!beginEdit(form, row, row?.name)) return;
      for (const [key, value] of Object.entries({ recordId: row.record_id, name: row.name, body: row.body, notes: row.notes,
        commentary: row.commentary, accessLevel: row.access_level, sortOrder: row.sort_order, status: row.status })) {
        if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value ?? "";
      }
      form.dataset.recordId = row.record_id;
      lockSinglePicker(form, "recordId", true);
      form.elements.namedItem("name")?.focus();
      notice(`正在编辑阅读版本「${row.name}」`);
      return;
    }
    if (defaultButton) {
      const row = loadedVersions.find(version => version.id === Number(defaultButton.dataset.defaultVersion));
      if (!row || !activeRecordId) return;
      const recordId = activeRecordId;
      await withSave(null, async () => {
        await api(`/records/${recordId}/default-version`, { versionId: row.id, versionRevision: row.revision },
          "PUT", Number(row.default_revision));
        try { await loadRelated(recordId); notice(`已将「${row.name}」设为默认阅读版本`, "success"); }
        catch { notice("默认阅读版本已保存，但列表刷新失败。", "error"); }
      });
      return;
    }
    if (deleteButton) {
      const row = loadedVersions.find(version => version.id === Number(deleteButton.dataset.deleteVersion));
      if (!row || row.is_original || !activeRecordId || saving || loading) return;
      const form = forms[0];
      const editing = Number(form?.dataset.id) === Number(row.id);
      if (!confirm(`删除阅读版本「${row.name}」？${editing && dirtyForms.has(form) ? "该版本未保存的修改也将丢失。" : ""}`)) return;
      const recordId = activeRecordId;
      await withSave(null, async () => {
        await api(`/record-versions/${row.id}`, {}, "DELETE", Number(row.revision));
        if (editing) { form.reset(); lockSinglePicker(form, "recordId", false); delete form.dataset.recordId; resetPickerFilters(form); delete form.dataset.id; delete form.dataset.revision; clearDirty(form); form.querySelector("[data-edit-state]").hidden = true; }
        try { await loadRelated(recordId); notice("阅读版本已删除", "success"); }
        catch { notice("阅读版本已删除，但列表刷新失败。", "error"); }
      });
      return;
    }
    if (unlinkButton && confirm("解除这条史事关联？")) {
      const row = loadedRelations.find(relation => relation.id === Number(unlinkButton.dataset.unlinkRelation));
      if (!row || !activeRecordId) return;
      const recordId = activeRecordId;
      await withSave(null, async () => {
        await api(`/relations/${row.id}`, {}, "DELETE", Number(row.revision));
        try { await loadRelated(recordId); notice("史事关联已解除", "success"); }
        catch { notice("史事关联已解除，但列表刷新失败。", "error"); }
      });
    }
  });
  if (!manager()) return;
  bindNewEntry(forms[0]);
  forms[0].addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formData(event.currentTarget);
    const id = Number(form.dataset.recordId || values.recordId);
    delete values.recordId;
    values.accessLevel = Number(values.accessLevel);
    values.sortOrder = Number(values.sortOrder);
    const versionId = form.dataset.id;
    await withSave(form, async () => {
      await api(versionId ? `/record-versions/${versionId}` : `/records/${id}/versions`, values,
        versionId ? "PUT" : "POST", versionId ? Number(form.dataset.revision) : undefined);
      clearDirty(form);
      form.reset();
      lockSinglePicker(form, "recordId", false);
      delete form.dataset.recordId;
      delete form.dataset.id;
      delete form.dataset.revision;
      resetPickerFilters(form);
      form.querySelector("[data-edit-state]").hidden = true;
      try { if (requestedRecordId === id) await loadRelated(id); notice("阅读版本已保存", "success"); }
      catch { notice("阅读版本已保存，但列表刷新失败。", "error"); }
    });
  });
  forms[1].addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formData(form);
    const id = Number(values.relationSource);
    delete values.relationSource;
    values.targetRecordId = Number(values.targetRecordId);
    await withSave(form, async () => {
      await api(`/records/${id}/relations`, values);
      clearDirty(form);
      try { if (requestedRecordId === id) await loadRelated(id); notice("史事关联已保存", "success"); }
      catch { notice("史事关联已保存，但列表刷新失败。", "error"); }
    });
  });
}

async function renderTopics() {
  const [items, records] = manager()
    ? await Promise.all([api("/topics"), api("/records")])
    : [await api("/topics"), []];
  const rows = items.map(item => card(item.title, manager() ? `Lv.${item.access_level} · ${item.status} · ${item.records.length} 条可访问史事` : `Lv.${item.access_level} · ${item.status}\n${item.summary}\n${item.records.length} 条可访问史事`,
    manager() ? `<button type="button" data-edit="${item.id}">编辑</button>` : "", manager() ? item.summary : null)).join("") || `<p class="empty">暂无专题史。</p>`;
  const fields = `${field("标题", "title")}${field("简介", "summary", "", "textarea")}${field("封面图 URL", "coverImage")}${associationPicker("关联史事", "recordIds", records)}${levelSelect()}<label>发布状态<select name="status"><option value="draft">草稿</option><option value="published">发布</option><option value="withdrawn">撤回</option></select></label><label>展示排序<select name="sortMode"><option value="chronology">按时间</option><option value="custom">指定顺序</option></select></label>${field("专题顺序", "displayOrder", 0, "number")}`;
  $("#workspace").innerHTML = `<section class="panel"><h1>专题史</h1><div class="list">${rows}</div></section>${manager() ? formPanel("新增 / 编辑专题", fields, "保存", true) : ""}`;
  bindAssociationPickers();
  $("#workspace").querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click", () => {
    const topic = items.find(item => item.id === Number(button.dataset.edit));
    const form = $("#editorForm");
    if (!beginEdit(form, topic, topic?.title)) return;
    for (const [key, value] of Object.entries({ ...topic, coverImage: topic.cover_image, accessLevel: topic.access_level,
      displayOrder: topic.display_order, sortMode: topic.sort_mode, recordIds: topic.records.map(record => record.id).join(",") })) {
      if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value ?? "";
    }
    setAssociationValue(form, "recordIds", topic.records.map(record => record.id));
    form.elements.namedItem("title")?.focus();
  }));
  bindForm(async values => {
    values.accessLevel = Number(values.accessLevel);
    values.displayOrder = Number(values.displayOrder);
    const form = $("#editorForm");
    values.recordIds = associationIds(values, form, "recordIds");
    const id = form.dataset.id;
    values.sortMode = values.sortMode || "chronology";
    await api(`/topics${id ? `/${id}` : ""}`, values, id ? "PUT" : "POST", id ? Number(form.dataset.revision) : undefined);
    delete form.dataset.id;
    delete form.dataset.revision;
  });
}

async function renderCommemorations() {
  const date = new Date().toISOString().slice(0, 10);
  const [items, records, topics] = manager()
    ? await Promise.all([api("/commemorations?all=1"), api("/records"), api("/topics")])
    : [await api(`/commemorations?date=${date}`), [], []];
  const rows = items.map(item => card(item.title, `${item.month} 月 ${item.day} 日 · ${item.yearsSince === null ? "周年待设" : `${item.yearsSince} 周年`}\nLv.${item.access_level} · ${item.enabled ? "启用" : "停用"} · 关联史事 ${item.related_record_ids.join(", ")}`,
    manager() ? `<button type="button" data-edit="${item.id}">编辑</button>` : "")).join("") || `<p class="empty">今天没有启用的纪念日。</p>`;
  const fields = `${field("标题", "title")}${field("月份", "month", 4, "number")}${field("日期", "day", 2, "number")}${field("成立年份", "eventYear", 2026, "number")}${field("说明", "description", "", "textarea")}${associationPicker("关联史事", "relatedRecordIds", records)}${associationPicker("关联专题", "relatedTopicIds", topics.filter(topic => topic.status === "published"), "topics")}${levelSelect()}${field("展示开始日期", "displayFrom", "", "date")}${field("展示结束日期", "displayUntil", "", "date")}<label class="checkbox-label"><input type="checkbox" name="enabled" /> 启用首页横幅</label>`;
  $("#workspace").innerHTML = `<section class="panel"><h1>今日纪念</h1><div class="list">${rows}</div></section>${manager() ? formPanel("新增 / 编辑纪念日", fields, "保存", true) : ""}`;
  bindAssociationPickers();
  $("#workspace").querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click", () => {
    const item = items.find(value => value.id === Number(button.dataset.edit));
    const form = $("#editorForm");
    if (!beginEdit(form, item, item?.title)) return;
    for (const [key, value] of Object.entries({ ...item, eventYear: item.event_year, accessLevel: item.access_level,
      displayFrom: item.display_from, displayUntil: item.display_until, relatedRecordIds: item.related_record_ids.join(","),
      relatedTopicIds: item.related_topic_ids.join(",") })) {
      if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value ?? "";
    }
    setAssociationValue(form, "relatedRecordIds", item.related_record_ids || []);
    setAssociationValue(form, "relatedTopicIds", item.related_topic_ids || []);
    form.elements.namedItem("enabled").checked = Boolean(item.enabled);
    form.elements.namedItem("title")?.focus();
  }));
  bindForm(async values => {
    values.month = Number(values.month); values.day = Number(values.day); values.eventYear = values.eventYear ? Number(values.eventYear) : null;
    values.enabled = $("#editorForm").elements.namedItem("enabled").checked;
    values.accessLevel = Number(values.accessLevel);
    const form = $("#editorForm");
    values.relatedRecordIds = associationIds(values, form, "relatedRecordIds");
    values.relatedTopicIds = associationIds(values, form, "relatedTopicIds");
    const id = form.dataset.id;
    await api(`/commemorations${id ? `/${id}` : ""}`, values, id ? "PUT" : "POST", id ? Number(form.dataset.revision) : undefined);
    delete form.dataset.id;
    delete form.dataset.revision;
  });
}

async function renderRoster() {
  const [meta, rows, people] = await Promise.all([api("/roster/meta"), api("/roster"), api("/characters")]);
  const list = rows.map(row => card(`${row.exam_no} · ${row.legal_name}`, `${row.username ? `已绑定账户 ${row.username}` : "未绑定"} · 激活尝试 ${row.activation_attempts}`,
    row.bound_at ? `${Number(currentUser.accessLevel || 0) >= 5 ? `<label>核验人物<select data-character-select="${esc(row.exam_no)}"><option value="">未关联</option>${people.filter(person => person.name === row.legal_name).map(person => `<option value="${Number(person.id)}" ${Number(row.character_id) === Number(person.id) ? "selected" : ""}>${esc(person.name)} · ${Number(person.id)}</option>`).join("")}</select></label><button type="button" data-bind-character="${esc(row.exam_no)}" data-revision="${Number(row.revision)}" data-biography-revision="${row.biography_revision == null ? "" : Number(row.biography_revision)}">核验并保存</button>` : '<span>核验人物归属需要 Lv.5</span>'}<button type="button" data-revoke="${esc(row.exam_no)}" data-revision="${Number(row.revision)}">撤销绑定</button>${row.biography_id && row.biography_character_id !== row.character_id ? '<span>列传人物关联待核对</span>' : ""}` : "")).join("") || `<p class="empty">名册为空；请先由管理员录入经核对的考号和姓名映射。</p>`;
  const fields = `${field("名册 JSON（entries: [{examNo, legalName}]）", "entries", "", "textarea", '{"entries":[{"examNo":"0424251501","legalName":""}]}')}<p class="hint">候选考号为 0424251501–0424251560。保存后仅显示一次激活凭据；系统不会预录入任何姓名或发放凭据。</p>`;
  $("#workspace").innerHTML = `<section class="panel"><h1>名册与身份绑定</h1><div class="list">${list}</div></section>${formPanel("批量导入 / 更新未绑定条目", fields)}`;
  $("#workspace").querySelectorAll("[data-revoke]").forEach(button => button.addEventListener("click", async () => {
    if (saving || loading || !confirm(`撤销 ${button.dataset.revoke} 的身份绑定？${dirty ? "当前未保存的名册编辑也将丢失。" : ""}`)) return;
    await withSave(null, async () => {
      await api(`/roster/${button.dataset.revoke}/revoke`, {}, "POST", Number(button.dataset.revision));
      clearAllDirty();
      const refreshed = await render();
      notice(refreshed ? "身份绑定已撤销" : "身份绑定已撤销，但列表刷新失败。", refreshed ? "success" : "error");
    });
  }));
  $("#workspace").querySelectorAll("[data-bind-character]").forEach(button => button.addEventListener("click", async () => {
    if (saving || loading || !confirm(`已核对该名册身份与所选人物档案的真实归属？${dirty ? "当前未保存的名册编辑也将丢失。" : ""}`)) return;
    const select = $("#workspace").querySelector(`[data-character-select="${button.dataset.bindCharacter}"]`);
    const characterId = select.value ? Number(select.value) : null;
    const biographyRevision = button.dataset.biographyRevision ? Number(button.dataset.biographyRevision) : null;
    await withSave(null, async () => {
      await api(`/roster/${button.dataset.bindCharacter}/character`, { characterId, biographyRevision }, "POST", Number(button.dataset.revision));
      clearAllDirty();
      const refreshed = await render();
      notice(refreshed ? "人物归属已更新" : "人物归属已更新，但列表刷新失败。", refreshed ? "success" : "error");
    });
  }));
  bindForm(async values => {
    let parsed;
    try { parsed = JSON.parse(values.entries); } catch { throw new Error("名册 JSON 格式无效"); }
    const result = await api("/roster", parsed, "POST", Number(meta.revision));
    const lines = result.issued.map(item => `${item.examNo}\t${item.activationCredential}`).join("\n");
    if (lines) alert(`请安全转交以下一次性激活凭据；关闭后系统不再显示：\n\n${lines}`);
    if (result.skippedCount) notice(`已跳过 ${result.skippedCount} 条已绑定名册记录`, "success");
  });
}

async function renderAccess() {
  const users = await api("/users");
  const records = await api("/records");
  const list = users.map(user => card(`${user.username} · ${user.role}`, `当前访问等级 Lv.${user.access_level || 0} · ${user.roster_exam_no || "未认证"}`,
    `<label>调整到 <select data-level="${user.id}">${[0, 1, 2, 3, 4, 5].map(level => `<option value="${level}" ${Number(user.access_level || 0) === level ? "selected" : ""}>Lv.${level}</option>`).join("")}</select></label><button type="button" data-save-level="${user.id}" data-revision="${user.revision}">保存等级</button>`)).join("");
  const recordList = records.map(record => `<label class="card checkbox-card"><input type="checkbox" data-record-check value="${record.id}" /><span>${esc(record.title)} · ${esc(record.date || "日期未录")} · Lv.${record.access_level || 0}</span></label>`).join("") || `<p class="empty">当前访问等级内没有史事。</p>`;
  $("#workspace").innerHTML = `<section class="panel"><h1>访问等级</h1><p class="hint">内容等级与管理角色分开校验。Lv.1 需完成身份认证；委员会可授予 Lv.2–5。每次变更写入审计日志。</p><div class="list">${list}</div></section><section class="panel"><h2>批量调整史事等级</h2><div class="toolbar"><label>筛选<select id="recordLevelFilter"><option value="all">全部可访问</option>${[0, 1, 2, 3, 4, 5].map(level => `<option value="${level}">Lv.${level}</option>`).join("")}</select></label><button type="button" id="selectAllRecords">全选当前结果</button></div><form id="bulkLevelForm"><div class="list">${recordList}</div>${levelSelect()}<button class="primary" type="submit">调整所选史事</button></form></section>`;
  $("#workspace").querySelectorAll("[data-save-level]").forEach(button => {
    const card = button.closest(".card");
    card.dataset.userLevelCard = "";
    button.addEventListener("click", async () => {
      const id = button.dataset.saveLevel;
      const accessLevel = Number($(`[data-level="${id}"]`).value);
      await withSave(null, async () => {
        await api(`/users/${id}/access-level`, { accessLevel }, "PUT", Number(button.dataset.revision));
        clearDirty(card);
        try {
          const refreshed = (await api("/users")).find(user => String(user.id) === id);
          if (!refreshed) throw new Error("用户已不在当前列表");
          button.dataset.revision = refreshed.revision;
          card.querySelector("p").textContent = `当前访问等级 Lv.${refreshed.access_level || 0} · ${refreshed.roster_exam_no || "未认证"}`;
          notice("访问等级已更新", "success");
        } catch { button.disabled = true; notice("访问等级已更新，但未取得新修订号，请重新进入本栏目。", "error"); }
      });
    });
  });
  const selectAll = $("#selectAllRecords");
  selectAll.addEventListener("click", () => {
    if (selectAll.disabled || saving || loading) return;
    $("#workspace").querySelectorAll("[data-record-check]").forEach(input => { input.checked = true; });
    markDirty($("#bulkLevelForm"));
  });
  let filterRequest = 0;
  let displayedFilter = "all";
  const bulkForm = $("#bulkLevelForm");
  $("#recordLevelFilter").addEventListener("change", async event => {
    const select = event.currentTarget;
    const value = select.value;
    if (!confirmDiscard(bulkForm)) { select.value = displayedFilter; return; }
    const request = ++filterRequest;
    const query = value === "all" ? "" : `?accessLevel=${value}`;
    bulkForm.inert = true;
    selectAll.disabled = true;
    bulkForm.setAttribute("aria-busy", "true");
    try {
      const filtered = await api(`/records${query}`);
      if (disposed || request !== filterRequest || !bulkForm.isConnected) return;
      bulkForm.querySelector(".list").innerHTML = filtered.map(record => `<label class="card checkbox-card"><input type="checkbox" data-record-check value="${record.id}" /><span>${esc(record.title)} · ${esc(record.date || "日期未录")} · Lv.${record.access_level || 0}</span></label>`).join("") || `<p class="empty">没有匹配史事。</p>`;
      displayedFilter = value;
      clearDirty(bulkForm);
    } catch (error) {
      if (!disposed && request === filterRequest) { select.value = displayedFilter; notice(error.message, "error"); }
    } finally {
      if (request === filterRequest) { bulkForm.inert = false; selectAll.disabled = false; bulkForm.removeAttribute("aria-busy"); }
    }
  });
  $("#bulkLevelForm").addEventListener("submit", async event => {
    event.preventDefault();
    const recordIds = [...event.currentTarget.querySelectorAll("[data-record-check]:checked")].map(input => Number(input.value));
    const accessLevel = Number(new FormData(event.currentTarget).get("accessLevel"));
    if (!recordIds.length) { notice("请先选择史事", "error"); return; }
    if ([...dirtyForms].some(item => item !== bulkForm && item.isConnected) && !confirm("批量保存后将刷新列表，确定放弃其他未保存的等级修改吗？")) return;
    await withSave(bulkForm, async () => {
      await api("/records/access-level", { recordIds, accessLevel }, "PUT");
      clearAllDirty();
      const refreshed = await render();
      notice(refreshed ? "批量等级调整已保存" : "批量等级调整已保存，但列表刷新失败。", refreshed ? "success" : "error");
    });
  });
}

async function render() {
  if (disposed || loading) return false;
  loading = true;
  $("#workspace").innerHTML = `<section class="panel"><p>正在加载…</p></section>`;
  try {
    if (activeTab === "committee") await renderCommittee();
    else if (activeTab === "biography") await renderBiography();
    else if (activeTab === "timeline") await renderTimeline();
    else if (activeTab === "versions") await renderVersions();
    else if (activeTab === "topics") await renderTopics();
    else if (activeTab === "commemorations") await renderCommemorations();
    else if (activeTab === "roster") await renderRoster();
    else if (activeTab === "access") await renderAccess();
    return true;
  } catch (error) {
    $("#workspace").innerHTML = `<section class="panel"><p class="error">${esc(error.message)}</p><button type="button" data-retry-render>重新加载</button></section>`;
    $("#workspace [data-retry-render]")?.addEventListener("click", () => render());
    return false;
  } finally { loading = false; }
}

async function start() {
  if (ownMode) { $("#workspace").classList.add("workspace--own"); $("#tabs").hidden = true; }
  if (!token) {
    $("#identity").textContent = "请先登录";
    $("#workspace").innerHTML = `<section class="panel"><p>请先 <a href="login.html">登录</a>。</p></section>`;
    return;
  }
  try {
    currentUser = options.user || await api("/auth/me");
    if ($("#identity")) $("#identity").textContent = ownMode ? `${currentUser.username} · Lv.${currentUser.accessLevel || 0}` : `${currentUser.username} · ${currentUser.role} · Lv.${currentUser.accessLevel || 0}`;
    if (embedded) {
      if (document.querySelector(".topbar")) document.querySelector(".topbar").hidden = true;
      $("#tabs").hidden = true;
    }
    drawTabs();
    await render();
  } catch {
    $("#identity").textContent = "登录已失效";
    $("#workspace").innerHTML = `<section class="panel"><p>请重新 <a href="login.html">登录</a>。</p></section>`;
    $("#tabs").hidden = true;
  }
}

const beforeUnload = event => { if (dirty || saving) { event.preventDefault(); event.returnValue = ""; } };
window.addEventListener("beforeunload", beforeUnload);
start();
return { isSaving: () => saving, hasUnsavedChanges: () => dirty, destroy: () => { disposed = true; window.removeEventListener("beforeunload", beforeUnload); root.removeEventListener("input", handleEdit); root.removeEventListener("change", handleEdit); } };
}

window.mountEditorial = (root, options) => createEditorial(root, options);
if (window.editorialEntryAllowed) createEditorial(document);
