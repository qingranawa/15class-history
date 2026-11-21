/* 管理后台共用文本、链接与日期格式化工具。 */
window.adminUtils = (() => {
function safeFileUrl(value) {
  try {
    const url = new URL(value, location.href);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "#";
  } catch { return "#"; }
}
function escHtml(s) {
  if (!s) return "";
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escAttr(s) {
  return escHtml(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function fmtDate(d) {
  if (!d) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(d))) return escHtml(d);
  try {
    const date = new Date(d);
    if (isNaN(date.getTime())) return escHtml(d);
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")} ${String(date.getHours()).padStart(2,"0")}:${String(date.getMinutes()).padStart(2,"0")}`;
  } catch { return escHtml(d); }
}

function typeLabel(t) {
  const map = { "zhengshi": "正史", "waishi": "外史", "xishi": "戏史" };
  return map[t] || "未知";
}

function typeIcon(t) {
  const map = { "text": "📝 文字", "image": "🖼️ 图片", "file": "📎 档案" };
  return map[t] || "未知";
}

  return { safeFileUrl, escHtml, escAttr, fmtDate, typeLabel, typeIcon };
})();
