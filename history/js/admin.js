// ===================== 管理面板 JS =====================
const { safeFileUrl, escHtml, escAttr, fmtDate, typeLabel, typeIcon } = window.adminUtils;
const API_BASE = "/api";
let currentUser = null;
let editorialController = null;

// ===================== Auth =====================
function getToken() { return localStorage.getItem("admin_token"); }
function setToken(t) { localStorage.setItem("admin_token", t); }
function clearToken() { localStorage.removeItem("admin_token"); }

async function api(path, options = {}) {
  const token = getToken();
  const headers = { "Content-Type": "application/json", ...options.headers };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}

function toast(msg, type = "info") {
  const container = document.getElementById("toastContainer");
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => { el.remove(); }, 3500);
}

// ===================== 登录 =====================
async function login() {
  const username = document.getElementById("loginUsername").value.trim();
  const password = document.getElementById("loginPassword").value;
  const errorEl = document.getElementById("loginError");
  if (!username || !password) { errorEl.textContent = "请填写用户名和密码"; return; }

  try {
    const data = await api("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    // 检查是否有管理权限（非普通 user）
    if (data.user.role === "user") {
      errorEl.textContent = "普通用户请从主页登录，管理面板仅限编纂委员访问";
      return;
    }
    setToken(data.token);
    currentUser = data.user;
    showApp();
    toast(`欢迎，${data.user.username}！`, "success");
  } catch (err) {
    errorEl.textContent = err.message;
  }
}

function logout() {
  if (editorialController?.isSaving()) return;
  if (editorialController?.hasUnsavedChanges() && !confirm("当前编辑尚未保存，确定退出吗？")) return;
  editorialController?.destroy();
  editorialController = null;
  clearToken();
  currentUser = null;
  document.getElementById("loginPage").hidden = false;
  document.getElementById("loginPage").style.display = "flex";
  document.getElementById("mainContent").hidden = true;
  document.getElementById("adminApp").style.display = "none";
  document.getElementById("loginUsername").value = "";
  document.getElementById("loginPassword").value = "";
}

async function checkAutoLogin() {
  const token = getToken();
  if (!token) return;
  try {
    const data = await api("/auth/me");
    if (data.role === "user") { clearToken(); return; }
    currentUser = data;
    showApp();
  } catch { clearToken(); }
}

function showApp() {
  document.getElementById("loginPage").hidden = true;
  document.getElementById("loginPage").style.display = "none";
  document.getElementById("mainContent").hidden = false;
  document.getElementById("adminApp").style.display = "flex";
  document.getElementById("sidebarUser").textContent =
    `${currentUser.username} · ${roleLabel(currentUser.role)}`;
  buildNav();
  navigate("dashboard");
}

// ===================== 角色标签 =====================
function roleLabel(role) {
  const map = {
    "Chairperson": "主任委员",
    "ExecutiveDeputyChair": "常务副主任委员",
    "SupervisorGeneral": "总监制委员",
    "DeputySupervisor": "总副监制委员",
    "Reviewer": "审定委员",
    "DraftWriter": "执笔委员",
    "MaterialCollector": "执书委员",
    "user": "普通用户",
  };
  return map[role] || "未知角色";
}

function statusLabel(s) {
  const map = { "draft": "草稿", "pending_review": "待审核", "approved": "已通过", "rejected": "已驳回" };
  return map[s] || "未知状态";
}

// ===================== 权限判断 =====================
function isAtLeast(role) {
  const levels = { "user":0, "MaterialCollector":1, "DraftWriter":2, "Reviewer":3, "SupervisorGeneral":4, "DeputySupervisor":4, "Chairperson":5, "ExecutiveDeputyChair":5 };
  return (levels[currentUser.role] || 0) >= (levels[role] || 0);
}

// ===================== 导航 =====================
function buildNav() {
  const nav = document.getElementById("sidebarNav");
  const groups = [
    { label: "概览", items: [{ id: "dashboard", icon: "📊", label: "工作台" }] },
    { label: "史事管理", items: [
      ...(isAtLeast("SupervisorGeneral") ? [{ id: "records", icon: "📜", label: "全部史事" }] : []),
      ...(isAtLeast("MaterialCollector") ? [{ id: "materials", icon: "📁", label: "素材" }] : []),
      ...(isAtLeast("DraftWriter") ? [{ id: "drafts", icon: "✍️", label: "草稿" }] : []),
      ...(isAtLeast("Reviewer") ? [{ id: "review", icon: "🔍", label: "待审核", badge: true }] : []),
      ...(isAtLeast("SupervisorGeneral") ? [{ id: "characters", icon: "👥", label: "相关人物" }] : []),
    ] },
    { label: "编纂管理", items: isAtLeast("DraftWriter") ? [["committee", "委员会史"], ["biography", "列传管理"], ["timeline", "大事年表"], ["relations", "史事关联"], ["topics", "专题史"], ["commemorations", "纪念日"]].map(([id, label]) => ({ id, icon: "📚", label })) : [] },
    { label: "组织与权限", items: [
      ...(isAtLeast("SupervisorGeneral") ? [{ id: "roster", icon: "👥", label: "班级名册" }, { id: "users", icon: "👤", label: "职员管理" }, { id: "access", icon: "🔐", label: "访问等级" }] : []),
      ...(["Chairperson", "ExecutiveDeputyChair"].includes(currentUser.role) ? [{ id: "system", icon: "⚙️", label: "系统设置" }] : []),
    ] },
  ];
  nav.innerHTML = groups.filter(group => group.items.length).map(group => `<section class="sidebar-group"><h3>${group.label}</h3>${group.items.map(i =>
    `<button type="button" data-nav="${i.id}" aria-label="${i.label}" title="${i.label}">${i.icon} <span>${i.label}</span>${i.badge ? "<span class=\"badge\" id=\"reviewBadge\"></span>" : ""}</button>`).join("")}</section>`).join("");
  nav.querySelectorAll("[data-nav]").forEach(button => button.addEventListener("click", () => navigate(button.dataset.nav)));
  if (isAtLeast("Reviewer")) updateReviewBadge();
}

const mobileSidebar = window.matchMedia("(max-width: 768px)");
function setSidebarOpen(open) {
  const sidebar = document.getElementById("adminSidebar");
  const toggle = document.querySelector("[data-sidebar-toggle]");
  const main = document.getElementById("mainContent");
  const expanded = mobileSidebar.matches && open;
  if (mobileSidebar.matches && !expanded && sidebar.contains(document.activeElement)) toggle.focus();
  sidebar.classList.toggle("is-open", expanded);
  toggle.setAttribute("aria-expanded", String(expanded));
  sidebar.inert = mobileSidebar.matches && !expanded;
  main.inert = expanded;
  toggle.textContent = expanded ? "× 关闭菜单" : "☰ 管理菜单";
}
mobileSidebar.addEventListener("change", () => setSidebarOpen(false));
setSidebarOpen(false);

document.querySelector("[data-sidebar-toggle]").addEventListener("click", () => {
  const toggle = document.querySelector("[data-sidebar-toggle]");
  setSidebarOpen(toggle.getAttribute("aria-expanded") !== "true");
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && document.getElementById("adminSidebar").classList.contains("is-open")) {
    setSidebarOpen(false);
    document.querySelector("[data-sidebar-toggle]").focus();
  }
});
document.addEventListener("click", event => {
  if (document.getElementById("adminSidebar").classList.contains("is-open") &&
      !event.target.closest("#adminSidebar, [data-sidebar-toggle]")) setSidebarOpen(false);
});

function navigate(view) {
  const link = document.querySelector(`.sidebar-nav [data-nav="${view}"]`);
  if (!link || editorialController?.isSaving()) return false;
  if (editorialController?.hasUnsavedChanges() && !confirm("当前编辑尚未保存，确定离开吗？")) return false;
  editorialController?.destroy();
  editorialController = null;
  setSidebarOpen(false);
  document.querySelectorAll(".sidebar-nav [data-nav]").forEach(a => { a.classList.remove("active"); a.removeAttribute("aria-current"); });
  link.classList.add("active"); link.setAttribute("aria-current", "page");
  const main = document.getElementById("mainContent");
  switch (view) {
    case "dashboard": renderDashboard(main); break;
    case "materials": renderMaterials(main); break;
    case "drafts": renderDrafts(main); break;
    case "review": renderReview(main); break;
    case "records": renderRecords(main); break;
    case "characters": renderCharacters(main); break;
    case "users": renderUsers(main); break;
    case "system": renderSystem(main); break;
    case "committee": case "biography": case "timeline": case "relations": case "topics": case "commemorations": case "roster": case "access":
      main.innerHTML = `<div class="admin-editorial"><div id="notice" class="notice" role="status" aria-live="polite"></div><nav id="tabs" hidden></nav><section id="workspace" class="workspace" aria-live="polite"></section></div>`;
      editorialController = window.mountEditorial(main.querySelector(".admin-editorial"), { admin: true, user: currentUser, token: getToken(), tab: view }); break;
  }
  return true;
}

// ===================== 模态框 =====================
function showModal(title, bodyHtml, onSave) {
  document.getElementById("modalContent").innerHTML = `
    <h2 id="adminModalTitle">${escHtml(title)}</h2>
    <div class="modal-body">${bodyHtml}</div>
    <div class="modal-actions">
      <button class="btn" onclick="closeModal()">取消</button>
      ${onSave ? "<button class=\"btn btn-primary\" id=\"modalSaveBtn\">保存</button>" : ""}
    </div>
  `;
  const overlay = document.getElementById("modalOverlay");
  if (overlay.style.display === "none") {
    overlay._trigger = document.activeElement;
    overlay._previousOverflow = document.body.style.overflow;
    overlay._background = [...document.body.children].filter(node => node !== overlay).map(node => ({ node, inert: node.inert, ariaHidden: node.getAttribute("aria-hidden") }));
    overlay._background.forEach(({ node }) => { node.inert = true; node.setAttribute("aria-hidden", "true"); });
    document.body.style.overflow = "hidden";
  }
  overlay.setAttribute("role", "dialog"); overlay.setAttribute("aria-modal", "true"); overlay.setAttribute("aria-labelledby", "adminModalTitle");
  overlay.style.display = "flex";
  overlay.querySelector("button, input, select, textarea")?.focus();
  if (onSave) {
    const saveButton = document.getElementById("modalSaveBtn");
    saveButton.addEventListener("click", async () => {
      if (saveButton.disabled) return;
      saveButton.disabled = true;
      try { await onSave(); closeModal(); }
      catch (err) { toast(err.message, "error"); }
      finally { saveButton.disabled = false; }
    });
  }
}

function closeModal() {
  const overlay = document.getElementById("modalOverlay");
  overlay.style.display = "none";
  for (const { node, inert, ariaHidden } of overlay._background || []) {
    node.inert = inert;
    if (ariaHidden === null) node.removeAttribute("aria-hidden"); else node.setAttribute("aria-hidden", ariaHidden);
  }
  overlay._background = null;
  document.body.style.overflow = overlay._previousOverflow || "";
  if (overlay._trigger?.isConnected) overlay._trigger.focus();
}

function formValue(id) {
  const el = document.getElementById(id);
  return el ? el.value : "";
}

function recordAccessLevelField(value = 0) {
  if (!isAtLeast("SupervisorGeneral")) return "";
  const selected = Number(value || 0);
  return `<div class="form-group"><label for="draftAccessLevel">访问等级</label>
    <select id="draftAccessLevel">${[0, 1, 2, 3, 4, 5].map(level =>
      `<option value="${level}" ${selected === level ? "selected" : ""}>Lv.${level}</option>`).join("")}</select>
  </div>`;
}

// ===================== 异步加载指示 =====================
async function updateReviewBadge() {
  try {
    const data = await api("/records?status=pending_review");
    const badge = document.getElementById("reviewBadge");
    if (badge && data.length > 0) badge.textContent = data.length;
    else if (badge) badge.style.display = "none";
  } catch { /* 暂无待审核 */ }
}

// ===================== 视图：工作台 =====================
async function renderDashboard(main) {
  main.innerHTML = "<h1>📊 工作台</h1><p class=\"subtitle\">编纂委员会管理系统</p>";
  try {
    const records = await api("/records");
    const approvedCount = records.filter(r => r.status === "approved").length;
    const pendingCount = records.filter(r => r.status === "pending_review").length;
    const draftCount = records.filter(r => r.status === "draft").length;

    main.innerHTML += `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-value">${records.length}</div><div class="stat-label">史事总数</div></div>
        <div class="stat-card"><div class="stat-value">${approvedCount}</div><div class="stat-label">已发布</div></div>
        <div class="stat-card"><div class="stat-value">${pendingCount}</div><div class="stat-label">待审核</div></div>
        <div class="stat-card"><div class="stat-value">${draftCount}</div><div class="stat-label">草稿</div></div>
      </div>
      <div class="card">
        <h3>📋 快捷操作</h3>
        <div class="btn-group" style="margin-top:12px">
          ${isAtLeast("DraftWriter") ? "<button class=\"btn btn-primary\" onclick=\"if(navigate('drafts'))showCreateDraftModal()\">✍️ 撰写新史事</button>" : ""}
          ${isAtLeast("MaterialCollector") ? "<button class=\"btn btn-success\" onclick=\"if(navigate('materials'))showCreateMaterialModal()\">📁 上传素材</button>" : ""}
          ${isAtLeast("Reviewer") ? "<button class=\"btn btn-warning\" onclick=\"navigate('review')\">🔍 审核稿件</button>" : ""}
        </div>
      </div>
    `;
  } catch (err) {
    main.innerHTML += `<div class="card"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

// ===================== 视图：素材 =====================
async function renderMaterials(main) {
  const isMaterialCollector = currentUser.role === "MaterialCollector";
  const canDecideMaterials = isAtLeast("MaterialCollector");
  main.innerHTML = `<h1>📁 素材</h1>
    <p class="subtitle">${canDecideMaterials ? "整理投稿，记录内容建议是否采纳" : "查看已提交的素材"}</p>
    ${isMaterialCollector ? "<div class=\"card\" style=\"padding:12px 16px;margin-bottom:16px;background:rgba(163,58,42,0.08);border-color:rgba(163,58,42,0.3);font-size:13px;color:var(--admin-muted)\">📋 <strong>整理流程</strong>：用户投稿默认「待整理」→ 审阅后「已整理确认」→ 确认可用「标记已采用」→ 执笔委员据此写史 → 完成后「归档」</div>" : ""}
    <div class="btn-group" style="margin-bottom:16px">
      <button class="btn btn-primary" onclick="showCreateMaterialModal()">📤 上传新素材</button>
      ${isMaterialCollector ? "<select id=\"matStatusFilter\" aria-label=\"素材状态筛选\" onchange=\"renderMaterials(document.getElementById('mainContent'))\" style=\"margin-left:8px;padding:8px 12px;background:var(--admin-bg);border:1px solid var(--admin-border);border-radius:6px;color:var(--admin-text)\"><option value=\"\">全部状态</option><option value=\"submitted\">待整理</option><option value=\"organized\">已整理</option><option value=\"in_use\">已采用</option><option value=\"archived\">已归档</option></select>" : ""}
    </div>
    <div id="materialsList"><p style="color:var(--admin-muted)">加载中...</p></div>`;

  try {
    let url = "/materials";
    if (isMaterialCollector) {
      const filterStatus = document.getElementById("matStatusFilter")?.value || "";
      if (filterStatus) url += "?status=" + filterStatus;
    }
    const materials = await api(url);
    const container = document.getElementById("materialsList");
    if (materials.length === 0) {
      container.innerHTML = "<div class=\"empty-state\"><div class=\"icon\">📭</div><p>暂无素材资料</p></div>";
      return;
    }
    container.innerHTML = `
      <table class="admin-table">
        <thead><tr><th>标题</th><th>类型</th><th>提交者</th><th>整理状态</th><th>采纳结果</th><th>时间</th><th>操作</th></tr></thead>
        <tbody>${materials.map(m => `
          <tr>
            <td><strong>${escHtml(m.title)}</strong></td>
            <td>${typeIcon(m.material_type)}</td>
            <td>${escHtml(m.submitter_name || "")}</td>
            <td>${matStatusBadge(m.status)}</td>
            <td>${materialDecisionBadge(m.decision)}</td>
            <td>${fmtDate(m.created_at)}</td>
            <td>
              <div class="btn-group">
                <button class="btn btn-sm btn-primary" onclick="viewMaterial(${Number(m.id) || 0})">查看</button>
                ${canEditMaterial(m) ? `<button class="btn btn-sm btn-success" onclick="editMaterial(${Number(m.id) || 0})">编辑</button>` : ""}
                ${canDecideMaterials ? `<button class="btn btn-sm btn-success" onclick="setMaterialDecision(${Number(m.id) || 0}, 'accepted')">采纳</button><button class="btn btn-sm btn-danger" onclick="setMaterialDecision(${Number(m.id) || 0}, 'rejected')">未采纳</button>` : ""}
                ${isMaterialCollector && m.status === "submitted" ? `<button class="btn btn-sm btn-warning" onclick="markMaterialOrganized(${Number(m.id) || 0})">📋 已整理确认</button>` : ""}
                ${isMaterialCollector && m.status === "organized" ? `<button class="btn btn-sm btn-warning" onclick="markMaterialInUse(${Number(m.id) || 0})">✓ 标记已采用</button>` : ""}
                ${isMaterialCollector && m.status === "in_use" ? `<button class="btn btn-sm" style="background:var(--admin-muted);color:#fff" onclick="markMaterialArchived(${Number(m.id) || 0})">📦 归档</button>` : ""}
                ${canDeleteMaterial(m) ? `<button class="btn btn-sm btn-danger" onclick="deleteMaterial(${Number(m.id) || 0})">删除</button>` : ""}
              </div>
            </td>
          </tr>`).join("")}</tbody>
      </table>`;
  } catch (err) {
    document.getElementById("materialsList").innerHTML =
      `<div class="empty-state"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

function canEditMaterial(m) {
  if (isAtLeast("SupervisorGeneral")) return true;
  if (isAtLeast("MaterialCollector")) return true;
  return false;
}

function canDeleteMaterial(m) {
  if (isAtLeast("SupervisorGeneral")) return true;
  if (m.submitter_id === currentUser.id) return true;
  return false;
}

function matStatusBadge(s) {
  const map = { "submitted": ["待整理", "status-pending_review"], "organized": ["已整理", "status-pending_review"], "in_use": ["编纂中", "status-approved"], "archived": ["已归档", "status-draft"] };
  const [label, cls] = map[s] || ["未知状态", "status-draft"];
  return `<span class="status-badge ${cls}">${label}</span>`;
}

function materialDecisionBadge(decision) {
  const map = {
    pending: ["待处理", "status-pending_review"],
    accepted: ["已采纳", "status-approved"],
    rejected: ["未采纳", "status-rejected"],
  };
  const [label, cls] = map[decision] || map.pending;
  return `<span class="status-badge ${cls}">${label}</span>`;
}

async function setMaterialDecision(id, decision) {
  try {
    await api(`/materials/${id}/decision`, {
      method: "PUT",
      body: JSON.stringify({ decision }),
    });
    toast(decision === "accepted" ? "已标记为采纳" : "已标记为未采纳", "success");
    renderMaterials(document.getElementById("mainContent"));
  } catch (err) {
    toast(err.message, "error");
  }
}

async function markMaterialOrganized(id) {
  try {
    await api(`/materials/${id}`, { method: "PUT", body: JSON.stringify({ status: "organized" }) });
    toast("已确认整理，可标记为采用", "success");
    renderMaterials(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

async function markMaterialInUse(id) {
  try {
    await api(`/materials/${id}`, { method: "PUT", body: JSON.stringify({ status: "in_use" }) });
    toast("已标记为采用，执笔委员可查看", "success");
    renderMaterials(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

async function markMaterialArchived(id) {
  try {
    await api(`/materials/${id}`, { method: "PUT", body: JSON.stringify({ status: "archived" }) });
    toast("已归档", "success");
    renderMaterials(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

function showCreateMaterialModal() {
  showModal("上传新素材", `
    <div class="form-group"><label for="matTitle">标题 *</label><input id="matTitle" placeholder="素材标题" /></div>
    <div class="form-group"><label for="matType">类型</label>
      <select id="matType"><option value="text">文字资料</option><option value="image">图片资料</option><option value="file">档案文件</option></select>
    </div>
    <div class="form-group"><label for="matContent">内容</label><textarea id="matContent" placeholder="素材内容（文字资料填写正文，图片/文件填写描述）"></textarea></div>
    <div class="form-group"><label for="matFileUrl">文件链接</label><input id="matFileUrl" placeholder="图片或文件的 URL 地址" /></div>
  `, async () => {
    const body = {
      title: formValue("matTitle"),
      materialType: formValue("matType"),
      content: formValue("matContent"),
      fileUrl: formValue("matFileUrl"),
    };
    if (!body.title) throw new Error("标题为必填项");
    await api("/materials", { method: "POST", body: JSON.stringify(body) });
    toast("素材上传成功", "success");
    renderMaterials(document.getElementById("mainContent"));
  });
}

async function viewMaterial(id) {
  const materials = await api("/materials");
  const m = materials.find(x => x.id === id);
  if (!m) return;
  showModal(`查看素材: ${m.title}`, `
    <div class="form-group"><label>标题</label><p>${escHtml(m.title)}</p></div>
    <div class="form-group"><label>类型</label><p>${typeIcon(m.material_type)}</p></div>
    <div class="form-group"><label>内容</label><div style="white-space:pre-wrap;background:var(--admin-bg);padding:12px;border-radius:6px">${escHtml(m.content)}</div></div>
    ${m.file_url ? `<div class="form-group"><label>文件链接</label><p><a href="${escAttr(safeFileUrl(m.file_url))}" rel="noopener noreferrer" target="_blank" style="color:var(--admin-primary-hover)">${escHtml(m.file_url)}</a></p></div>` : ""}
    <div class="form-group"><label>采纳结果</label><p>${materialDecisionBadge(m.decision)}</p></div>
    <div class="form-group"><label>提交者</label><p>${escHtml(m.submitter_name || "")} · ${fmtDate(m.created_at)}</p></div>
  `);
}

async function editMaterial(id) {
  const materials = await api("/materials");
  const m = materials.find(x => x.id === id);
  if (!m) return;
  showModal("编辑素材", `
    <div class="form-group"><label for="matTitle">标题</label><input id="matTitle" value="${escAttr(m.title)}" /></div>
    <div class="form-group"><label for="matType">类型</label>
      <select id="matType">${["text","image","file"].map(t => `<option value="${t}" ${m.material_type === t ? "selected" : ""}>${t === "text" ? "文字资料" : t === "image" ? "图片资料" : "档案文件"}</option>`).join("")}</select>
    </div>
    <div class="form-group"><label for="matContent">内容</label><textarea id="matContent">${escHtml(m.content)}</textarea></div>
    <div class="form-group"><label for="matFileUrl">文件链接</label><input id="matFileUrl" value="${escAttr(m.file_url || "")}" /></div>
  `, async () => {
    await api(`/materials/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        title: formValue("matTitle"), materialType: formValue("matType"),
        content: formValue("matContent"), fileUrl: formValue("matFileUrl"),
      }),
    });
    toast("素材修改成功", "success");
    renderMaterials(document.getElementById("mainContent"));
  });
}

async function deleteMaterial(id) {
  if (!confirm("确认删除此素材？此操作不可撤销。")) return;
  try {
    await api(`/materials/${id}`, { method: "DELETE" });
    toast("素材已删除", "success");
    renderMaterials(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

// ===================== 视图：草稿（DraftWriter） =====================
async function renderDrafts(main) {
  main.innerHTML = `<h1>✍️ 草稿</h1><p class="subtitle">撰写和管理草稿与退回稿件</p>
    <div class="card" style="padding:12px 16px;margin-bottom:16px;background:rgba(163,58,42,0.08);border-color:rgba(163,58,42,0.3);font-size:13px;color:var(--admin-muted)">
      📋 <strong>工作流</strong>：新建稿件 → 编辑内容 → <span style="color:#f59e0b">提交审核</span> → 审定委员审核 → <span style="color:#22c55e">通过发布</span> / <span style="color:#ef4444">驳回修改</span>
      ${currentUser.role === "DraftWriter" ? "<br>💡 提示：写完稿件后别忘了点 <span style=\"color:#f59e0b\">提交审核</span>，否则审定委员看不到！" : ""}
    </div>
    <div class="btn-group" style="margin-bottom:16px">
      <button class="btn btn-primary" onclick="showCreateDraftModal()">✍️ 新建稿件</button>
      <select id="draftStatusFilter" aria-label="稿件状态筛选" onchange="renderDrafts(document.getElementById('mainContent'))" style="margin-left:8px;padding:8px 12px;background:var(--admin-bg);border:1px solid var(--admin-border);border-radius:6px;color:var(--admin-text)">
        <option value="">草稿与退回</option>
        <option value="draft">草稿</option>
        <option value="rejected">已驳回</option>
      </select>
    </div>
    <div id="draftsList"><p style="color:var(--admin-muted)">加载中...</p></div>`;

  try {
    const filterStatus = document.getElementById("draftStatusFilter")?.value || "";
    let url = "/records";
    const params = [];
    if (filterStatus) params.push(`status=${filterStatus}`);
    if (params.length) url += "?" + params.join("&");

    const records = await api(url);
    let filtered = filterStatus
      ? records
      : records.filter(r => r.status === "draft" || r.status === "rejected");
    // 执笔委员只查看自己的草稿和退回稿件
    if (currentUser.role === "DraftWriter") {
      filtered = filtered.filter(r => r.author_id === currentUser.id);
    }

    const container = document.getElementById("draftsList");
    if (filtered.length === 0) {
      container.innerHTML = "<div class=\"empty-state\"><div class=\"icon\">📝</div><p>暂无稿件</p></div>";
      return;
    }
    container.innerHTML = `
      <table class="admin-table">
        <thead><tr><th>标题</th><th>学期</th><th>类型</th><th>状态</th><th>作者</th><th>日期</th><th>操作</th></tr></thead>
        <tbody>${filtered.map(r => `
          <tr>
            <td><strong>${escHtml(r.title)}</strong></td>
            <td>${escHtml(r.grade)}</td>
            <td>${typeLabel(r.type)}</td>
            <td>${statusBadge(r.status)}</td>
            <td>${escHtml(r.author_name || "")}</td>
            <td>${fmtDate(r.date || r.created_at)}</td>
            <td>
              <div class="btn-group">
                <button class="btn btn-sm btn-primary" onclick="viewDraft(${Number(r.id) || 0})">查看</button>
                ${canEditDraft(r) ? `<button class="btn btn-sm btn-success" onclick="editDraft(${Number(r.id) || 0})">编辑</button>` : ""}
                ${canSubmitReview(r) ? `<button class="btn btn-sm btn-warning" onclick="submitReview(${Number(r.id) || 0})">提交审核</button>` : ""}
                ${isAtLeast("SupervisorGeneral") ? `<button class="btn btn-sm btn-danger" onclick="deleteRecord(${Number(r.id) || 0})">删除</button>` : ""}
              </div>
            </td>
          </tr>`).join("")}</tbody>
      </table>`;
  } catch (err) {
    document.getElementById("draftsList").innerHTML =
      `<div class="empty-state"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

function canEditDraft(r) {
  if (isAtLeast("SupervisorGeneral")) return true;
  if (r.author_id === currentUser.id && (r.status === "draft" || r.status === "rejected")) return true;
  return false;
}

function canSubmitReview(r) {
  return isAtLeast("DraftWriter") && r.author_id === currentUser.id &&
    (r.status === "draft" || r.status === "rejected");
}

function showCreateDraftModal() {
  showModal("新建史事稿件", `
    <div class="form-group"><label for="draftTitle">标题 *</label><input id="draftTitle" placeholder="史事标题" /></div>
    <div class="form-group"><label for="draftGrade">学期 *</label>
      <select id="draftGrade">
        <option value="七上">七上</option><option value="七下" selected>七下</option>
        <option value="八上">八上</option><option value="八下">八下</option>
        <option value="九上">九上</option><option value="九下">九下</option>
      </select>
    </div>
    <div class="form-group"><label for="draftType">类型</label>
      <select id="draftType"><option value="zhengshi">正史</option><option value="waishi">外史</option><option value="xishi">戏史</option></select>
    </div>
    <div class="form-group"><label for="draftDate">日期</label><input id="draftDate" type="date" /></div>
    <div class="form-group"><label for="draftContent">正文 *</label><textarea id="draftContent" placeholder="史事正文，支持 [b]粗体[/b]、[=]居中[/=]、[poem]诗歌[/poem] 等标签" style="min-height:200px"></textarea></div>
    <div class="form-group"><label for="draftHonorific">评语</label><input id="draftHonorific" placeholder="如：—— 史称XXX，为15班XXX之始。" /></div>
    <div class="form-group"><label for="draftNotes">注释</label><input id="draftNotes" placeholder="补充说明（可选）" /></div>
    ${recordAccessLevelField()}
    <div class="form-group" style="margin-top:8px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;color:#f59e0b">
        <input type="checkbox" id="draftAutoSubmit" style="width:auto;accent-color:#f59e0b" />
        创建后直接提交审核（跳过草稿阶段）
      </label>
    </div>
  `, async () => {
    const body = {
      title: formValue("draftTitle"), grade: formValue("draftGrade"),
      type: formValue("draftType"), date: formValue("draftDate"),
      content: formValue("draftContent"), honorific: formValue("draftHonorific"),
      notes: formValue("draftNotes"),
    };
    if (isAtLeast("SupervisorGeneral")) body.accessLevel = Number(formValue("draftAccessLevel"));
    if (!body.title || !body.grade) throw new Error("标题和学期为必填项");
    // 勾选了"创建后直接提交审核" → 直接以 pending_review 状态创建，跳过草稿阶段喵
    if (document.getElementById("draftAutoSubmit").checked) {
      body.status = "pending_review";
    }
    const result = await api("/records", { method: "POST", body: JSON.stringify(body) });
    if (body.status === "pending_review") {
      toast("稿件已创建并提交审核", "success");
    } else {
      toast("稿件创建成功（草稿状态），记得点「提交审核」", "info");
    }
    renderDrafts(document.getElementById("mainContent"));
    updateReviewBadge();
  });
}

async function viewDraft(id) {
  const records = await api("/records");
  const r = records.find(x => x.id === id);
  if (!r) return;
  showModal(`史事: ${r.title}`, `
    <div style="margin-bottom:16px">${statusBadge(r.status)} <span style="color:var(--admin-muted);margin-left:8px">${escHtml(r.grade)} · ${typeLabel(r.type)} · ${fmtDate(r.date || r.created_at)}</span></div>
    <div class="form-group"><label>正文</label><div style="white-space:pre-wrap;background:var(--admin-bg);padding:16px;border-radius:6px;max-height:300px;overflow-y:auto">${escHtml(r.content)}</div></div>
    ${r.honorific ? `<div class="form-group"><label>评语</label><p>${escHtml(r.honorific)}</p></div>` : ""}
    ${r.notes ? `<div class="form-group"><label>注释</label><p>${escHtml(r.notes)}</p></div>` : ""}
    ${r.review_comment ? `<div class="form-group"><label>审核意见</label><p style="color:${r.status==="rejected"?"var(--admin-danger)":"var(--admin-success)"}">${escHtml(r.review_comment)}</p></div>` : ""}
    <div class="form-group"><label>作者</label><p>${escHtml(r.author_name || "")} · ${fmtDate(r.created_at)}</p></div>
  `);
}

async function editDraft(id) {
  const records = await api("/records");
  const r = records.find(x => x.id === id);
  if (!r) return;
  let versions = [];
  let versionsError = "";
  try { versions = await api(`/records/${id}/versions`); }
  catch (err) { versionsError = err.message; }
  const versionFields = version => `
    <div class="form-group"><label>版本名称</label><input name="name" maxlength="100" required value="${escAttr(version.name || "")}" /></div>
    <div class="form-group"><label>正文</label><textarea name="body" style="min-height:160px">${escHtml(version.body || "")}</textarea></div>
    <div class="form-group"><label>注释</label><textarea name="notes">${escHtml(version.notes || "")}</textarea></div>
    <div class="form-group"><label>评语</label><textarea name="commentary">${escHtml(version.commentary || "")}</textarea></div>
    <div class="form-group"><label>访问等级</label><input name="accessLevel" type="number" min="${Number(r.access_level) || 0}" max="5" value="${Number(version.access_level) || 0}" /></div>
    <div class="form-group"><label>排序</label><input name="sortOrder" type="number" value="${Number(version.sort_order) || 0}" /></div>
    <div class="form-group"><label>状态</label><select name="status">${[["draft", "草稿"], ["published", "发布"], ["withdrawn", "撤回"]].map(([value, label]) => `<option value="${value}" ${version.status === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="makeDefault" style="width:auto" ${version.is_default ? "checked" : ""} />保存后设为默认阅读版本</label>`;
  const versionManager = `
    <section class="form-group draft-version-manager" aria-labelledby="draftVersionsTitle">
      <h3 id="draftVersionsTitle">阅读版本</h3>
      <p class="subtitle">在这里添加、编辑和发布这篇史事的不同版本；读者会在标题上方切换已发布版本。</p>
      ${versionsError ? `<p class="error" role="alert">版本加载失败：${escHtml(versionsError)}</p><button type="button" id="retryDraftVersions">重试加载</button>` : ""}
      <div id="draftVersionList">${versions.map(version => `
        <details class="draft-version-item">
          <summary>${escHtml(version.name)}${version.is_default ? " · 默认" : ""} · ${escHtml(version.status)}</summary>
          <form data-version-editor="${Number(version.id)}">${versionFields(version)}
            <div class="btn-group"><button class="btn btn-primary" type="submit">保存此版本</button>
              ${version.status === "published" && !version.is_default ? `<button class="btn" type="button" data-set-default="${Number(version.id)}">设为默认</button>` : ""}
              ${!version.is_original ? `<button class="btn btn-danger" type="button" data-delete-version="${Number(version.id)}">删除版本</button>` : ""}</div>
        </form></details>`).join("") || (!versionsError ? "<p>暂无版本，请添加第一个版本。</p>" : "")}</div>
      <details class="draft-version-item"><summary>添加新版本</summary><form id="newDraftVersion">${versionFields({ name: "", body: "", notes: "", commentary: "", access_level: r.access_level || 0, sort_order: 1, status: "draft" })}
        <div class="form-group"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="makeDefault" style="width:auto" />保存后设为默认阅读版本</label></div>
        <button class="btn btn-primary" type="submit">添加版本</button></form></details>
    </section>`;
  showModal("编辑稿件", `
    <div class="form-group"><label for="draftTitle">标题</label><input id="draftTitle" value="${escAttr(r.title)}" /></div>
    <div class="form-group"><label for="draftGrade">学期</label>
      <select id="draftGrade">${["七上","七下","八上","八下","九上","九下"].map(g => `<option value="${g}" ${r.grade===g?"selected":""}>${g}</option>`).join("")}</select>
    </div>
    <div class="form-group"><label for="draftType">类型</label>
      <select id="draftType">${["zhengshi","waishi","xishi"].map(t => `<option value="${t}" ${r.type===t?"selected":""}>${typeLabel(t)}</option>`).join("")}</select>
    </div>
    <div class="form-group"><label for="draftDate">日期</label><input id="draftDate" type="date" value="${escAttr(r.date || "")}" /></div>
    <div class="form-group"><label for="draftContent">正文</label><textarea id="draftContent" style="min-height:200px">${escHtml(r.content)}</textarea></div>
    <div class="form-group"><label for="draftHonorific">评语</label><input id="draftHonorific" value="${escAttr(r.honorific || "")}" /></div>
    <div class="form-group"><label for="draftNotes">注释</label><input id="draftNotes" value="${escAttr(r.notes || "")}" /></div>
    ${versionManager}
    ${recordAccessLevelField(r.access_level)}
    <div class="form-group" style="margin-top:8px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;color:#f59e0b">
        <input type="checkbox" id="draftAutoSubmit" style="width:auto;accent-color:#f59e0b" />
        保存并提交审核
      </label>
    </div>
  `, async () => {
    const body = {
      title: formValue("draftTitle"), grade: formValue("draftGrade"),
      type: formValue("draftType"), date: formValue("draftDate"),
      content: formValue("draftContent"), honorific: formValue("draftHonorific"),
      notes: formValue("draftNotes"),
    };
    if (isAtLeast("SupervisorGeneral")) body.accessLevel = Number(formValue("draftAccessLevel"));
    if (document.getElementById("draftAutoSubmit").checked) {
      body.status = "pending_review";
    }
    await api(`/records/${id}`, { method: "PUT", body: JSON.stringify(body) });
    toast(body.status === "pending_review" ? "稿件已保存并提交审核" : "稿件已更新", "success");
    renderDrafts(document.getElementById("mainContent"));
  });
  const modalContent = document.getElementById("modalContent");
  const refreshVersionEditor = async (excludeForm = null) => {
    const fields = ["draftTitle", "draftGrade", "draftType", "draftDate", "draftContent", "draftHonorific", "draftNotes", "draftAccessLevel", "draftAutoSubmit"];
    const values = Object.fromEntries(fields.map(field => {
      const element = modalContent.querySelector(`#${field}`);
      return [field, element?.type === "checkbox" ? element.checked : element?.value];
    }));
    const versionDrafts = [...modalContent.querySelectorAll("form[data-version-editor], #newDraftVersion")]
      .filter(form => form !== excludeForm).map(form => ({
        selector: form.id ? `#${form.id}` : `form[data-version-editor="${form.dataset.versionEditor}"]`,
        open: form.closest("details")?.open,
        fields: [...form.elements].filter(element => element.name && element.name !== "makeDefault").map(element =>
          [element.name, element.type === "checkbox" ? element.checked : element.value]),
      }));
    await editDraft(id);
    const refreshed = document.getElementById("modalContent");
    for (const [field, value] of Object.entries(values)) {
      const element = refreshed.querySelector(`#${field}`);
      if (!element || value === undefined) continue;
      if (element.type === "checkbox") element.checked = value;
      else element.value = value;
    }
    for (const draft of versionDrafts) {
      const form = refreshed.querySelector(draft.selector);
      if (!form) continue;
      if (draft.open) form.closest("details").open = true;
      for (const [name, value] of draft.fields) {
        const element = form.elements.namedItem(name);
        if (!element) continue;
        if (element.type === "checkbox") element.checked = value;
        else element.value = value;
      }
    }
  };
  modalContent.querySelector("#retryDraftVersions")?.addEventListener("click", () => {
    if (confirm("重新载入会重开稿件编辑窗口，尚未保存的修改将保留在当前窗口。确定吗？")) void refreshVersionEditor();
  });
  const saveVersion = async (form, versionId) => {
    const data = new FormData(form);
    const values = {
      name: String(data.get("name") || "").trim(), body: String(data.get("body") || ""),
      notes: String(data.get("notes") || ""), commentary: String(data.get("commentary") || ""),
      accessLevel: Number(data.get("accessLevel")), sortOrder: Number(data.get("sortOrder")), status: String(data.get("status")),
    };
    if (!values.name) throw new Error("请填写版本名称");
    if (!Number.isInteger(values.accessLevel) || values.accessLevel < Number(r.access_level || 0) || values.accessLevel > 5) throw new Error("版本访问等级不能比史事更公开");
    if (data.get("makeDefault") === "on" && values.status !== "published") throw new Error("只有已发布的版本可以设为默认");
    const savedResult = await api(versionId ? `/record-versions/${versionId}` : `/records/${id}/versions`, {
      method: versionId ? "PUT" : "POST", body: JSON.stringify(values),
      ...(versionId ? { headers: { "If-Match": `"${form.dataset.revision}"` } } : {}),
    });
    if (data.get("makeDefault") === "on") {
      const updatedVersions = await api(`/records/${id}/versions`);
      const saved = updatedVersions.find(version => Number(version.id) === Number(versionId || savedResult.id));
      if (!saved || saved.status !== "published") throw new Error("版本已保存；只有已发布的版本可以设为默认");
      const current = updatedVersions.find(version => version.is_default);
      await api(`/records/${id}/default-version`, { method: "PUT", body: JSON.stringify({ versionId: saved.id, versionRevision: saved.revision }),
        headers: { "If-Match": `"${Number(current?.default_revision) || 1}"` } });
    }
    toast(versionId ? "版本已保存" : "版本已添加", "success");
    await refreshVersionEditor(form);
  };
  modalContent.querySelectorAll("form[data-version-editor]").forEach(form => {
    form.dataset.revision = String(versions.find(version => Number(version.id) === Number(form.dataset.versionEditor))?.revision || 1);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      button.disabled = true;
      try { await saveVersion(form, Number(form.dataset.versionEditor)); } catch (err) { toast(err.message, "error"); }
      finally { if (button.isConnected) button.disabled = false; }
    });
  });
  modalContent.querySelector("#newDraftVersion")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try { await saveVersion(form, null); } catch (err) { toast(err.message, "error"); }
    finally { if (button.isConnected) button.disabled = false; }
  });
  modalContent.querySelectorAll("[data-set-default]").forEach(button => button.addEventListener("click", async () => {
    const version = versions.find(item => Number(item.id) === Number(button.dataset.setDefault));
    const current = versions.find(item => item.is_default);
    if (!version || !current || button.disabled) return;
    button.disabled = true;
    try {
      await api(`/records/${id}/default-version`, { method: "PUT", body: JSON.stringify({ versionId: version.id, versionRevision: version.revision }),
        headers: { "If-Match": `"${Number(current.default_revision) || 1}"` } });
      toast("已设置默认阅读版本", "success");
      await refreshVersionEditor();
    } catch (err) { toast(err.message, "error"); }
    finally { if (button.isConnected) button.disabled = false; }
  }));
  modalContent.querySelectorAll("[data-delete-version]").forEach(button => button.addEventListener("click", async () => {
    const version = versions.find(item => Number(item.id) === Number(button.dataset.deleteVersion));
    if (!version || !confirm(`确定删除阅读版本「${version.name}」？`)) return;
    button.disabled = true;
    try {
      await api(`/record-versions/${version.id}`, { method: "DELETE", headers: { "If-Match": `"${version.revision}"` } });
      toast("阅读版本已删除", "success");
      await refreshVersionEditor(button.closest("form"));
    } catch (err) { toast(err.message, "error"); }
    finally { if (button.isConnected) button.disabled = false; }
  }));
}

async function submitReview(id) {
  if (!confirm("确认提交审核？提交后将无法编辑。")) return;
  try {
    await api(`/records/${id}/submit-review`, { method: "POST" });
    toast("已提交审核", "success");
    renderDrafts(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

// ===================== 视图：待审核（Reviewer） =====================
async function renderReview(main) {
  main.innerHTML = `<h1>🔍 待审核</h1><p class="subtitle">审核执笔委员提交的史事稿件</p>
    <div id="reviewList"><p style="color:var(--admin-muted)">加载中...</p></div>`;

  try {
    const records = await api("/records?status=pending_review");
    const container = document.getElementById("reviewList");
    if (records.length === 0) {
      container.innerHTML = "<div class=\"empty-state\"><div class=\"icon\">✅</div><p>暂无待审核稿件</p></div>";
      return;
    }
    container.innerHTML = records.map(r => `
      <div class="card">
        <h3>${escHtml(r.title)} <span style="font-size:12px;color:var(--admin-muted);font-weight:normal">${escHtml(r.grade)} · ${typeLabel(r.type)}</span></h3>
        <div style="white-space:pre-wrap;background:var(--admin-bg);padding:16px;border-radius:6px;margin:12px 0;max-height:200px;overflow-y:auto">${escHtml(r.content)}</div>
        ${r.honorific ? `<p style="color:var(--admin-muted)">${escHtml(r.honorific)}</p>` : ""}
        <p style="font-size:12px;color:var(--admin-muted);margin-top:8px">作者: ${escHtml(r.author_name || "")} · ${fmtDate(r.created_at)}</p>
        <div class="btn-group" style="margin-top:12px">
          <button class="btn btn-success" onclick="approveRecord(${Number(r.id) || 0})">✅ 通过</button>
          <button class="btn btn-danger" onclick="showRejectModal(${Number(r.id) || 0})">❌ 驳回</button>
        </div>
      </div>
    `).join("");
  } catch (err) {
    document.getElementById("reviewList").innerHTML =
      `<div class="empty-state"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

async function approveRecord(id) {
  try {
    await api(`/records/${id}/review`, {
      method: "POST",
      body: JSON.stringify({ action: "approve", comment: "审核通过" }),
    });
    toast("审核通过，已自动发布", "success");
    renderReview(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

function showRejectModal(id) {
  showModal("驳回稿件", `
    <p style="margin-bottom:12px;color:var(--admin-muted)">请填写驳回理由，稿件将退回执笔委员修改。</p>
    <label for="rejectComment">驳回理由</label><textarea id="rejectComment" class="review-comment" placeholder="驳回理由（必填）..." rows="4"></textarea>
  `, async () => {
    const comment = formValue("rejectComment");
    if (!comment.trim()) throw new Error("请填写驳回理由");
    await api(`/records/${id}/review`, {
      method: "POST",
      body: JSON.stringify({ action: "reject", comment }),
    });
    toast("已驳回，稿件退回执笔委员", "success");
    renderReview(document.getElementById("mainContent"));
  });
}

// ===================== 视图：全部史事（SupervisorGeneral+） =====================
async function renderRecords(main) {
  main.innerHTML = `<h1>📜 全部史事</h1><p class="subtitle">仅显示已审核发布的史事记录</p>
    <div id="recordsList"><p style="color:var(--admin-muted)">加载中...</p></div>`;

  try {
    const records = await api("/records?status=approved");
    const container = document.getElementById("recordsList");
    if (records.length === 0) {
      container.innerHTML = "<div class=\"empty-state\"><div class=\"icon\">📭</div><p>暂无史事</p></div>";
      return;
    }
    container.innerHTML = `
      <table class="admin-table">
        <thead><tr><th>ID</th><th>标题</th><th>学期</th><th>类型</th><th>作者</th><th>操作</th></tr></thead>
        <tbody>${records.map(r => `
          <tr>
            <td>${Number(r.id) || 0}</td>
            <td><strong>${escHtml(r.title)}</strong></td>
            <td>${escHtml(r.grade)}</td>
            <td>${typeLabel(r.type)}</td>
            <td>${escHtml(r.author_name || "")}</td>
            <td>
              <div class="btn-group">
                <button class="btn btn-sm btn-primary" onclick="viewDraft(${Number(r.id) || 0})">查看</button>
                <button class="btn btn-sm btn-success" onclick="editDraft(${Number(r.id) || 0})">编辑</button>
                <button class="btn btn-sm btn-danger" onclick="deleteRecord(${Number(r.id) || 0})">删除</button>
              </div>
            </td>
          </tr>`).join("")}</tbody>
      </table>`;
  } catch (err) {
    document.getElementById("recordsList").innerHTML =
      `<div class="empty-state"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

async function deleteRecord(id) {
  if (!confirm("确认删除此史事？此操作不可撤销。")) return;
  try {
    await api(`/records/${id}`, { method: "DELETE" });
    toast("史事已删除", "success");
    renderRecords(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

// ===================== 视图：全部人物 =====================
async function renderCharacters(main) {
  main.innerHTML = `<h1>👥 全部人物</h1><p class="subtitle">管理班级史记相关人物档案</p>
    <div class="btn-group" style="margin-bottom:16px">
      <button class="btn btn-primary" onclick="showCreateCharModal()">➕ 添加人物</button>
    </div>
    <div id="charList"><p style="color:var(--admin-muted)">加载中...</p></div>`;

  try {
    const chars = await api("/characters");
    const container = document.getElementById("charList");
    if (chars.length === 0) {
      container.innerHTML = "<div class=\"empty-state\"><div class=\"icon\">👤</div><p>暂无人物档案</p></div>";
      return;
    }
    container.innerHTML = `
      <table class="admin-table">
        <thead><tr><th>姓名</th><th>别号</th><th>性别</th><th>初龄</th><th>操作</th></tr></thead>
        <tbody>${chars.map(c => `
          <tr>
            <td><strong>${escHtml(c.name)}</strong></td>
            <td>${escHtml((c.nicknames || []).join(" · "))}</td>
            <td>${escHtml(c.gender || "")}</td>
            <td>${escHtml(String(c.firstAge || c.first_age || ""))}</td>
            <td>
              <div class="btn-group">
                <button class="btn btn-sm btn-primary" onclick="viewChar(${Number(c.id) || 0})">查看</button>
                <button class="btn btn-sm btn-success" onclick="editChar(${Number(c.id) || 0})">编辑</button>
                ${isAtLeast("SupervisorGeneral") ? `<button class="btn btn-sm btn-danger" onclick="deleteChar(${Number(c.id) || 0})" ${Number(currentUser.accessLevel || 0) < 5 ? 'disabled title="删除人物需要 Lv.5"' : ""}>删除</button>` : ""}
              </div>
            </td>
          </tr>`).join("")}</tbody>
      </table>`;
  } catch (err) {
    document.getElementById("charList").innerHTML =
      `<div class="empty-state"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

function showCreateCharModal() {
  showModal("添加人物", `
    <div class="form-group"><label for="charName">姓名 *</label><input id="charName" placeholder="人物姓名" /></div>
    <div class="form-group"><label for="charNicks">别号（逗号分隔）</label><input id="charNicks" placeholder="如：屎高祖, 屎皇帝" /></div>
    <div class="form-group"><label for="charGender">性别</label><select id="charGender"><option value="">不详</option><option value="男">男</option><option value="女">女</option></select></div>
    <div class="form-group"><label for="charAge">初龄</label><input id="charAge" placeholder="初次出场年龄，如 13" /></div>
    <div class="form-group"><label for="charTraits">特征</label><input id="charTraits" placeholder="如：带眼镜、调皮" /></div>
    <div class="form-group"><label for="charDesc">描述</label><textarea id="charDesc" placeholder="人物详情描述"></textarea></div>
  `, async () => {
    const nicknames = formValue("charNicks").split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    await api("/characters", {
      method: "POST",
      body: JSON.stringify({
        name: formValue("charName"), nicknames,
        gender: formValue("charGender"), firstAge: formValue("charAge"),
        traits: formValue("charTraits"), desc: formValue("charDesc"),
      }),
    });
    toast("人物已添加", "success");
    renderCharacters(document.getElementById("mainContent"));
  });
}

async function viewChar(id) {
  const chars = await api("/characters");
  const c = chars.find(x => x.id === id);
  if (!c) return;
  const nicks = (c.nicknames || []).join(" · ");
  showModal(`人物: ${c.name}`, `
    <div class="form-group"><label>姓名</label><p>${escHtml(c.name)}</p></div>
    ${nicks ? `<div class="form-group"><label>别号</label><p>🏷️ ${escHtml(nicks)}</p></div>` : ""}
    <div class="form-group"><label>性别</label><p>${escHtml(c.gender || "不详")}</p></div>
    <div class="form-group"><label>初龄</label><p>${escHtml(String(c.firstAge || c.first_age || "不详"))}</p></div>
    ${c.traits ? `<div class="form-group"><label>特征</label><p>${escHtml(c.traits)}</p></div>` : ""}
    <div class="form-group"><label>描述</label><div style="white-space:pre-wrap;background:var(--admin-bg);padding:12px;border-radius:6px">${escHtml(c.desc || c.description || "")}</div></div>
  `);
}

async function editChar(id) {
  const chars = await api("/characters");
  const c = chars.find(x => x.id === id);
  if (!c) return;
  const nicks = (c.nicknames || []).join(", ");
  showModal("编辑人物", `
    <div class="form-group"><label for="charName">姓名${Number(currentUser.accessLevel || 0) < 5 ? "（修改需要 Lv.5）" : ""}</label><input id="charName" value="${escAttr(c.name)}" ${Number(currentUser.accessLevel || 0) < 5 ? "readonly" : ""} /></div>
    <div class="form-group"><label for="charNicks">别号（逗号分隔）</label><input id="charNicks" value="${escAttr(nicks)}" /></div>
    <div class="form-group"><label for="charGender">性别</label><select id="charGender">${["", "男", "女"].map(g => `<option value="${g}" ${(c.gender||"")===g?"selected":""}>${g||"不详"}</option>`).join("")}</select></div>
    <div class="form-group"><label for="charAge">初龄</label><input id="charAge" value="${escAttr(String(c.firstAge || c.first_age || ""))}" /></div>
    <div class="form-group"><label for="charTraits">特征</label><input id="charTraits" value="${escAttr(c.traits || "")}" /></div>
    <div class="form-group"><label for="charDesc">描述</label><textarea id="charDesc" style="min-height:120px">${escHtml(c.desc || c.description || "")}</textarea></div>
  `, async () => {
    const nicknames = formValue("charNicks").split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    await api(`/characters/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        name: formValue("charName"), nicknames,
        gender: formValue("charGender"), firstAge: formValue("charAge"),
        traits: formValue("charTraits"), desc: formValue("charDesc"),
      }),
    });
    toast("人物已更新", "success");
    renderCharacters(document.getElementById("mainContent"));
  });
}

async function deleteChar(id) {
  if (!confirm("确认删除此人物？")) return;
  try {
    await api(`/characters/${id}`, { method: "DELETE" });
    toast("人物已删除", "success");
    renderCharacters(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

// ===================== 视图：职员管理 =====================
async function renderUsers(main) {
  main.innerHTML = `<h1>👤 职员管理</h1><p class="subtitle">管理编纂委员会成员账号</p>
    <div class="btn-group" style="margin-bottom:16px">
      <button class="btn btn-primary" onclick="showCreateUserModal()">➕ 添加委员</button>
    </div>
    <div id="usersList"><p style="color:var(--admin-muted)">加载中...</p></div>`;

  try {
    const users = await api("/users");
    const container = document.getElementById("usersList");
    container.innerHTML = `
      <table class="admin-table">
        <thead><tr><th>用户名</th><th>角色</th><th>注册时间</th><th>操作</th></tr></thead>
        <tbody>${users.map(u => `
          <tr>
            <td><strong>${escHtml(u.username)}</strong></td>
            <td>${roleLabel(u.role)}</td>
            <td>${fmtDate(u.created_at)}</td>
            <td>
              <div class="btn-group">
                ${canManageUserRole(u) ? `<button class="btn btn-sm btn-success" onclick="showChangeRoleModal(${Number(u.id) || 0}, ${escAttr(JSON.stringify(String(u.username)))}, ${escAttr(JSON.stringify(String(u.role)))})">改角色</button>` : ""}
                ${canDeleteUser(u) ? `<button class="btn btn-sm btn-danger" onclick="deleteUser(${Number(u.id) || 0}, ${escAttr(JSON.stringify(String(u.username)))})">删除</button>` : ""}
              </div>
            </td>
          </tr>`).join("")}</tbody>
      </table>`;
  } catch (err) {
    document.getElementById("usersList").innerHTML =
      `<div class="empty-state"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

function canManageUserRole(target) {
  const levels = { "user":0, "MaterialCollector":1, "DraftWriter":2, "Reviewer":3, "SupervisorGeneral":4, "DeputySupervisor":4, "Chairperson":5, "ExecutiveDeputyChair":5 };
  if ((levels[currentUser.role] || 0) <= (levels[target.role] || 0)) return false;
  if (currentUser.role === "DeputySupervisor" && target.role === "SupervisorGeneral") return false;
  if (currentUser.role === "ExecutiveDeputyChair" && target.role === "Chairperson") return false;
  return true;
}

function canDeleteUser(target) {
  return canManageUserRole(target);
}

function showCreateUserModal() {
  const manageableRoles = ["user", "MaterialCollector", "DraftWriter", "Reviewer"];
  if (isAtLeast("Chairperson")) manageableRoles.push("SupervisorGeneral", "DeputySupervisor", "ExecutiveDeputyChair");
  else if (isAtLeast("SupervisorGeneral")) manageableRoles.push("SupervisorGeneral"); // 可以创建同级

  showModal("添加委员", `
    <div class="form-group"><label for="newUsername">用户名 *</label><input id="newUsername" placeholder="登录用户名" /></div>
    <div class="form-group"><label for="newPassword">密码 *</label><input id="newPassword" type="password" placeholder="至少6位" /></div>
    <div class="form-group"><label for="newRole">角色</label>
      <select id="newRole">${manageableRoles.map(r => `<option value="${r}">${roleLabel(r)}</option>`).join("")}</select>
    </div>
  `, async () => {
    const username = formValue("newUsername");
    const password = formValue("newPassword");
    if (!username || !password) throw new Error("用户名和密码为必填项");
    await api("/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password, role: formValue("newRole") }),
    });
    toast("委员账号创建成功", "success");
    renderUsers(document.getElementById("mainContent"));
  });
}

function showChangeRoleModal(userId, username, currentRole) {
  const manageableRoles = ["user", "MaterialCollector", "DraftWriter", "Reviewer"];
  if (isAtLeast("Chairperson")) manageableRoles.push("SupervisorGeneral", "DeputySupervisor", "ExecutiveDeputyChair");
  else if (isAtLeast("SupervisorGeneral")) manageableRoles.push("DeputySupervisor");

  showModal(`修改角色: ${username}`, `
    <p style="color:var(--admin-muted);margin-bottom:16px">当前角色: ${roleLabel(currentRole)}</p>
    <div class="form-group"><label for="newRole">新角色</label>
      <select id="newRole">${manageableRoles.map(r => `<option value="${r}" ${r===currentRole?"selected":""}>${roleLabel(r)}</option>`).join("")}</select>
    </div>
  `, async () => {
    await api(`/users/${userId}/role`, {
      method: "PUT",
      body: JSON.stringify({ role: formValue("newRole") }),
    });
    toast("角色更新成功", "success");
    renderUsers(document.getElementById("mainContent"));
  });
}

async function deleteUser(userId, username) {
  if (!confirm(`确认删除委员「${username}」？此操作不可撤销。`)) return;
  try {
    await api(`/users/${userId}`, { method: "DELETE" });
    toast(`已删除委员 ${username}`, "success");
    renderUsers(document.getElementById("mainContent"));
  } catch (err) { toast(err.message, "error"); }
}

// ===================== 视图：系统 =====================
async function renderSystem(main) {
  main.innerHTML = `<h1>⚙️ 系统</h1><p class="subtitle">系统开关、站点配置与操作审计</p>
    <section class="system-section" id="systemConfigPanel"></section>
    <section class="system-section" id="systemLogsPanel"></section>`;

  await Promise.all([
    renderSystemConfig(document.getElementById("systemConfigPanel")),
    renderSystemLogs(document.getElementById("systemLogsPanel")),
  ]);
}

// ===================== 系统：操作日志 =====================
async function renderSystemLogs(main) {
  main.innerHTML = `<h2 class="system-section__title">📋 操作日志</h2><p class="system-section__description">系统操作审计记录</p>
    <div id="logsList"><p style="color:var(--admin-muted)">加载中...</p></div>`;

  try {
    const logs = await api("/logs?limit=200");
    const container = document.getElementById("logsList");
    if (logs.length === 0) {
      container.innerHTML = "<div class=\"empty-state\"><div class=\"icon\">📋</div><p>暂无操作日志</p></div>";
      return;
    }
    container.innerHTML = `
      <table class="admin-table">
        <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>目标</th><th>详情</th></tr></thead>
        <tbody>${logs.map(l => `
          <tr>
            <td style="white-space:nowrap">${fmtDate(l.created_at)}</td>
            <td>${escHtml(l.username || "")}</td>
            <td>${actionLabel(l.action)}</td>
            <td>${escHtml(l.target_type || "")} ${l.target_id ? "#"+escHtml(l.target_id) : ""}</td>
            <td style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escAttr(l.details || "")}">${escHtml(l.details || "")}</td>
          </tr>`).join("")}</tbody>
      </table>`;
  } catch (err) {
    document.getElementById("logsList").innerHTML =
      `<div class="empty-state"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

function actionLabel(a) {
  const map = { "login":"登录", "create_user":"创建用户", "delete_user":"删除用户", "change_role":"修改角色", "update_material_decision":"更新投稿采纳结果",
    "create_record":"创建史事", "update_record":"更新史事", "delete_record":"删除史事",
    "submit_review":"提交审核", "approve_record":"审核通过", "reject_record":"审核驳回",
    "create_character":"创建人物", "update_character":"更新人物", "delete_character":"删除人物",
    "create_material":"上传素材", "update_material":"修改素材", "delete_material":"删除素材",
    "update_config":"更新系统配置" };
  return map[a] || "未知操作";
}

// ===================== 系统：配置 =====================
async function renderSystemConfig(main) {
  main.innerHTML = "<h2 class=\"system-section__title\">🔧 系统配置</h2><p class=\"system-section__description\">系统统计、首页默认年级与权限信息</p>";

  try {
    const config = await api("/config");
    const grades = ["七上", "七下", "八上", "八下", "九上", "九下"];
    const defaultGrade = grades.includes(config.defaultGrade) ? config.defaultGrade : "八上";
    main.innerHTML += `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-value">${escHtml(String(config.users ?? ""))}</div><div class="stat-label">注册用户</div></div>
        <div class="stat-card"><div class="stat-value">${escHtml(String(config.records ?? ""))}</div><div class="stat-label">史事总数</div></div>
        <div class="stat-card"><div class="stat-value">${escHtml(String(config.materials ?? ""))}</div><div class="stat-label">素材总数</div></div>
      </div>
      <div class="card">
        <h3>📋 可用角色</h3>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">
          ${config.roles.map(r => `<span style="padding:6px 12px;background:var(--admin-bg);border-radius:6px;font-size:13px">${roleLabel(r)}</span>`).join("")}
        </div>
      </div>
      <div class="card">
        <h3>🔧 权限组说明</h3>
        <table class="admin-table">
          <thead><tr><th>角色</th><th>权限概述</th></tr></thead>
          <tbody>
            <tr><td>主任委员</td><td>最高权限，管理所有内容、用户、系统配置</td></tr>
            <tr><td>常务副主任委员</td><td>仅次于主任，不可修改主任账号</td></tr>
            <tr><td>总监制委员</td><td>管理所有内容 + 下级委员账号，不可改系统配置</td></tr>
            <tr><td>总副监制委员</td><td>同总监制，不可操作总监制账号</td></tr>
            <tr><td>审定委员</td><td>审核稿件（通过/驳回），不可直接编辑正文</td></tr>
            <tr><td>执笔委员</td><td>编写/修改史事正文，提交审核</td></tr>
            <tr><td>执书委员</td><td>上传/管理素材资料，不可访问史书正文</td></tr>
          </tbody>
        </table>
      </div>
    `;
    const gradeOptions = grades.map((grade) =>
      "<option value=\"" + grade + "\"" + (grade === defaultGrade ? " selected" : "") + ">" + grade + "</option>"
    ).join("");
    main.insertAdjacentHTML(
      "beforeend",
      [
        "<div class=\"card system-default-grade-card\">",
        "<h3>🏫 首页默认年级</h3>",
        "<p class=\"default-grade-setting__hint\">访客打开首页且未指定年级时，将默认进入这里设置的年级。</p>",
        "<div class=\"default-grade-setting__controls\">",
        "<select id=\"defaultGradeSelect\" aria-label=\"首页默认学期\" class=\"default-grade-setting__select\">",
        gradeOptions,
        "</select>",
        "<button class=\"btn btn-primary\" id=\"saveDefaultGradeBtn\">保存默认年级</button>",
        "<span id=\"defaultGradeStatus\" class=\"default-grade-setting__status\"></span>",
        "</div>",
        "</div>",
      ].join("")
    );
    document.getElementById("saveDefaultGradeBtn").addEventListener("click", saveDefaultGrade);
  } catch (err) {
    main.innerHTML += `<div class="card"><p style="color:var(--admin-danger)">加载失败: ${escHtml(err.message)}</p></div>`;
  }
}

async function saveDefaultGrade() {
  const select = document.getElementById("defaultGradeSelect");
  const button = document.getElementById("saveDefaultGradeBtn");
  const status = document.getElementById("defaultGradeStatus");
  if (!select || !button || !status) return;

  button.disabled = true;
  status.textContent = "保存中...";
  status.classList.remove("default-grade-setting__status--error");
  status.classList.add("default-grade-setting__status--pending");
  try {
    await api("/config", {
      method: "PUT",
      body: JSON.stringify({ defaultGrade: select.value }),
    });
    status.textContent = "已保存为 " + select.value;
    status.classList.remove("default-grade-setting__status--pending");
    toast("首页默认年级已更新为 " + select.value, "success");
  } catch (err) {
    status.textContent = err.message;
    status.classList.remove("default-grade-setting__status--pending");
    status.classList.add("default-grade-setting__status--error");
  } finally {
    button.disabled = false;
  }
}

// ===================== 工具函数 =====================
function statusBadge(s) {
  return `<span class="status-badge status-${escAttr(s)}">${statusLabel(s)}</span>`;
}

// ===================== 注册 =====================
async function register() {
  const username = document.getElementById("regUsername").value.trim();
  const password = document.getElementById("regPassword").value.trim();
  const errorEl = document.getElementById("loginError");
  if (!username || !password) { errorEl.textContent = "请填写用户名和密码"; return; }
  if (/[一-鿿]/.test(username)) { errorEl.textContent = "账户名不能包含中文，请使用英文或拼音"; return; }

  try {
    const data = await api("/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    toast(data.message || "注册成功", "success");
    // 自动填充登录表单
    document.getElementById("loginUsername").value = username;
    document.getElementById("loginPassword").value = password;
    // 切换到登录模式
    switchTab("login");
    errorEl.textContent = "";
  } catch (err) {
    errorEl.textContent = err.message;
  }
}

function switchTab(tab) {
  document.querySelectorAll(".login-tab").forEach(t => { const active = t.dataset.tab === tab; t.classList.toggle("active", active); t.setAttribute("aria-selected", String(active)); t.tabIndex = active ? 0 : -1; });
  document.getElementById("loginForm").style.display = tab === "login" ? "block" : "none";
  document.getElementById("registerForm").style.display = tab === "register" ? "block" : "none";
  document.getElementById("loginError").textContent = "";
}

// ===================== 初始化 =====================
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("loginBtn").addEventListener("click", login);
  document.getElementById("loginPassword").addEventListener("keypress", (e) => {
    if (e.key === "Enter") login();
  });
  document.getElementById("loginUsername").addEventListener("keypress", (e) => {
    if (e.key === "Enter") document.getElementById("loginPassword").focus();
  });
  document.getElementById("registerBtn").addEventListener("click", register);
  document.getElementById("regPassword").addEventListener("keypress", (e) => {
    if (e.key === "Enter") register();
  });
  document.getElementById("regUsername").addEventListener("keypress", (e) => {
    if (e.key === "Enter") document.getElementById("regPassword").focus();
  });
  document.querySelectorAll(".login-tab").forEach(tab => {
    tab.addEventListener("click", () => switchTab(tab.dataset.tab));
    tab.addEventListener("keydown", e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const next = tab.dataset.tab === "login" ? "register" : "login"; switchTab(next); document.querySelector(`.login-tab[data-tab="${next}"]`).focus(); } });
  });
  checkAutoLogin();
});

// 点击模态框背景关闭
document.addEventListener("click", (e) => {
  if (e.target.id === "modalOverlay") closeModal();
});

document.addEventListener("keydown", event => {
  const overlay = document.getElementById("modalOverlay");
  if (!overlay || overlay.style.display === "none") return;
  if (event.key === "Escape") { event.preventDefault(); closeModal(); return; }
  if (event.key !== "Tab") return;
  const items = [...overlay.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')].filter(x => x.getClientRects().length);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (!overlay.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
  else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});
