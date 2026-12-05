/* global historyData, extraHistory, dramaHistory, characters */
// ======================= 前端登录验证（后端 JWT） =======================
window._historyInitialized = false;

// API 基础路径（部署时修改为实际 Worker 地址）
const API_BASE = "/api";
let autoLoginPromise = null;
let liveData = new WeakSet();

// 令牌管理
function getToken() {
  try { return localStorage.getItem("site_token"); } catch { return null; }
}
function setToken(t) {
  localStorage.setItem("site_token", t);
}
function clearToken() {
  try { localStorage.removeItem("site_token"); localStorage.removeItem("site_user"); } catch { /* 存储不可用时仍清理内存状态。 */ }
  autoLoginPromise = null;
}

function syncAccountNav(user) {
  const accountLink = document.querySelector(".page-nav__login");
  if (!accountLink) return;

  const isAccountPage = /\/account\.html$/.test(window.location.pathname);
  if (user) {
    accountLink.textContent = "账户";
    accountLink.href = "account.html";
    if (isAccountPage) accountLink.setAttribute("aria-current", "page");
    else accountLink.removeAttribute("aria-current");
    return;
  }

  accountLink.textContent = "登录";
  accountLink.href = "login.html";
  if (isAccountPage) accountLink.removeAttribute("aria-current");
}

async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = { "Content-Type": "application/json", ...options.headers };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}


function showWelcomeMessage(username, role, rosterVerified) {
  const hero = document.querySelector(".hero");
  if (!hero) return;
  const welcomeDiv = document.createElement("div");
  welcomeDiv.className = "welcome-message";
  const roleMap = {
    Chairperson: "主任委员", ExecutiveDeputyChair: "常务副主任委员",
    SupervisorGeneral: "总监制委员", DeputySupervisor: "总副监制委员",
    Reviewer: "审定委员", DraftWriter: "执笔委员", MaterialCollector: "执书委员", user: "",
  };
  const roleLabel = roleMap[role] || "";
  const greeting = document.createElement("span");
  greeting.textContent = `✨ 欢迎！${username}${roleLabel ? " · " + roleLabel : ""} ✨`;
  welcomeDiv.appendChild(greeting);
  if (rosterVerified) {
  const editorialLink = document.createElement("a");
  editorialLink.href = "editorial.html?tab=biography&own=1";
  editorialLink.className = "admin-entry-link";
  editorialLink.textContent = "编辑本人列传";
  welcomeDiv.appendChild(editorialLink);
  }
  if (role && role !== "user") {
    const adminLink = document.createElement("a");
    adminLink.href = "admin.html";
    adminLink.className = "admin-entry-link";
    adminLink.textContent = "⚙️ 管理面板";
    welcomeDiv.appendChild(adminLink);
  }
  document.getElementById("submitLink")?.classList.remove("hidden");
  hero.insertAdjacentElement("afterend", welcomeDiv);
}

/** 从 API 加载数据并覆盖全局变量 */
async function loadDataFromAPI() {
  try {
    // 加载正史（已审核）+ 外史 + 戏史
    const [zhengshiRecords, waishiRecords, xishiRecords, chars] = await Promise.all([
      apiFetch("/records?type=zhengshi&status=approved"),
      apiFetch("/records?type=waishi&status=approved"),
      apiFetch("/records?type=xishi&status=approved"),
      apiFetch("/characters"),
    ]);

    // 验证所有响应后再覆盖，避免某个接口异常时留下部分更新的数据。
    if (![zhengshiRecords, waishiRecords, xishiRecords, chars].every(Array.isArray)) {
      throw new Error("数据格式无效");
    }
    const mappedChars = chars.map((c) => ({
      ...c,
      nicknames: Array.isArray(c.nicknames) ? c.nicknames : [],
      firstAge: c.firstAge || c.first_age || "",
      desc: c.desc || c.description || "",
    }));
    liveData = new WeakSet([...zhengshiRecords, ...waishiRecords, ...xishiRecords, ...mappedChars].filter(item => item && typeof item === "object"));
    historyData.records.length = 0;
    historyData.records.push(...zhengshiRecords);
    if (typeof extraHistory !== "undefined") {
      extraHistory.records.length = 0;
      extraHistory.records.push(...waishiRecords);
    }
    if (typeof dramaHistory !== "undefined") {
      dramaHistory.records.length = 0;
      dramaHistory.records.push(...xishiRecords);
    }
    if (typeof characters !== "undefined") {
      characters.length = 0;
      characters.push(...mappedChars);
    } else {
      window.characters = mappedChars;
    }
    return true;
  } catch (err) {
    // A static copy can be stale after an administrator raises a record's
    // access level. Fail closed instead of rendering that copy during an API
    // outage.
    if (typeof historyData !== "undefined") historyData.records.length = 0;
    if (typeof extraHistory !== "undefined") extraHistory.records.length = 0;
    if (typeof dramaHistory !== "undefined") dramaHistory.records.length = 0;
    if (typeof characters !== "undefined") characters.length = 0;
    window.characters = typeof characters === "undefined" ? [] : characters;
    console.warn("API 数据加载失败，已清空静态回退数据:", err.message);
    return false;
  }
}

/** 加载首页默认年级配置，API 不可用时由 controls.js 使用本地默认值 */
async function loadSiteConfig() {
  try {
    const config = await apiFetch("/config/public");
    window.historyDefaultGrade = config.defaultGrade;
    const heroDefaultGrade = document.getElementById("heroDefaultGrade");
    if (heroDefaultGrade) heroDefaultGrade.textContent = config.defaultGrade;
  } catch (err) {
    console.warn("首页配置加载失败，使用本地默认值:", err.message);
  }
}

async function loadCommemorationBanner() {
  const host = document.getElementById("commemorationBanner");
  if (!host) return;
  try {
    const items = await apiFetch("/commemorations/today");
    if (!Array.isArray(items) || !items.length) { host.hidden = true; return; }
    const item = items[0];
    const title = document.createElement("strong");
    title.textContent = item.title;
    const description = document.createElement("span");
    const years = item.yearsSince;
    description.textContent = years === null ? item.description :
      (years === 0 ? "今日为成立纪念日" : `今天是第 ${years} 周年${item.description ? ` · ${item.description}` : ""}`);
    host.replaceChildren(title, description);
    host.hidden = false;
  } catch {
    host.hidden = true;
  }
}

/** 从后端登录 */
async function loginViaAPI(username, password) {
  const data = await apiFetch("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  try {
    setToken(data.token);
    localStorage.setItem("site_user", JSON.stringify(data.user));
  } catch {
    clearToken();
    throw new Error("浏览器无法保存登录状态，请检查隐私或存储设置");
  }
  return data.user;
}

/** 注册站点账户 */
async function registerViaAPI(username, password) {
  return apiFetch("/auth/register", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

/** 自动登录（已存储 token） */
async function autoLogin() {
  if (!autoLoginPromise) {
    autoLoginPromise = (async () => {
      const token = getToken();
      if (!token) {
        syncAccountNav(null);
        return null;
      }
      try {
        const data = await apiFetch("/auth/me");
        syncAccountNav(data);
        return data;
      } catch {
        clearToken();
        syncAccountNav(null);
        return null;
      }
    })();
  }
  return autoLoginPromise;
}

// 旧版共享密码不能签发 API 令牌；账户迁移须通过编纂委员会办理。

window.siteAuth = {
  apiFetch,
  isLiveData: item => liveData.has(item),
  loginViaAPI,
  registerViaAPI,
  autoLogin,
  getToken,
  setToken,
  clearToken,
};

// ===================== 主流程 =====================
document.addEventListener("DOMContentLoaded", () => {
  const mainContent = document.getElementById("mainContent");
  if (!mainContent) {
    if (document.querySelector(".page-nav__login")) void autoLogin();
    return;
  }

  /** 初始化网站（加载数据 + 启动应用） */
  async function initSite() {
    mainContent.classList.remove("hidden");
    // API failure clears legacy data.js copies so stale records cannot bypass current access levels.
    const [dataLoaded] = await Promise.all([loadDataFromAPI(), loadSiteConfig(), loadCommemorationBanner()]);
    if (!dataLoaded) {
      const notice = document.createElement("p");
      notice.setAttribute("role", "status");
      notice.textContent = "班史服务暂不可用；为保护受限史事，已停止展示本地过期资料。";
      mainContent.querySelector(".hero")?.insertAdjacentElement("afterend", notice);
    }

    if (typeof window.initHistory === "function") {
      window.initHistory();
    }
  }

  // 先以访客身份打开首页，不再强制等待登录
  initSite();

  // 已有登录态时继续自动识别，并恢复登录用户专属入口
  autoLogin().then((user) => {
    if (user) {
      syncAccountNav(user);
      showWelcomeMessage(user.username, user.role, user.rosterVerified);
    }
  });
});
