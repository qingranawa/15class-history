// 通用工具函数
export function escapeHtml(str) {
    if (!str) return "";
    return String(str).replace(/[&<>"']/g, function(m) {
        if (m === "&") return "&amp;";
        if (m === "<") return "&lt;";
        if (m === ">") return "&gt;";
        if (m === '"') return "&quot;";
        if (m === "'") return "&#39;";
        return m;
    });
}

// 只识别受支持的标记；每次扫描都向前推进，限制嵌套深度。
export function parseCustomTags(value) {
    const tags = { b: ["<strong>", "</strong>"], l: ["<em>", "</em>"], "=": ['<div style="text-align:center;">', "</div>"], poem: ['<div class="poem">', "</div>"] };
    const input = String(value || "");
    const re = /\[(\/?)(b|l|=|poem)\]/g;
    const stack = [{ text: "" }];
    let pos = 0, match;
    while ((match = re.exec(input))) {
        stack[stack.length - 1].text += escapeHtml(input.slice(pos, match.index));
        pos = re.lastIndex;
        if (!match[1] && stack.length < 65) {
            stack.push({ tag: match[2], text: "", literal: match[0] });
        } else if (match[1] && stack.length > 1 && stack[stack.length - 1].tag === match[2]) {
            const node = stack.pop();
            stack[stack.length - 1].text += tags[node.tag][0] + node.text + tags[node.tag][1];
        } else {
            stack[stack.length - 1].text += match[0];
        }
    }
    stack[stack.length - 1].text += escapeHtml(input.slice(pos));
    while (stack.length > 1) {
        const node = stack.pop();
        stack[stack.length - 1].text += node.literal + node.text;
    }
    return stack[0].text;
}

export function formatContent(content) {
    return parseCustomTags(String(content || "").replace(/\r\n?/g, "\n")).replace(/\n/g, "<br>");
}

// 纯日期是日历日期；时间戳按本地时间处理。
export function dateParts(value) {
    if (!value) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
    if (match) {
        const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
        const d = new Date(0);
        d.setUTCFullYear(year, month - 1, day);
        if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
        return { year, month, day };
    }
    if (typeof value !== "string") return null;
    const timestamp = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}/.exec(value);
    if (!timestamp || !dateParts(timestamp[1])) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

export function formatCalendarDate(value) {
    const p = dateParts(value);
    return p ? `${p.year}年${p.month}月${p.day}日` : "";
}

export function calendarDateKey(value) {
    const p = dateParts(value);
    return p ? p.year * 10000 + p.month * 100 + p.day : null;
}

export function sortByDate(records) {
    return [...records].sort((a, b) => {
        if (!a.date && !b.date) return 0;
        if (!a.date) return 1;
        if (!b.date) return -1;
        const aKey = calendarDateKey(a.date), bKey = calendarDateKey(b.date);
        return aKey == null ? (bKey == null ? 0 : 1) : bKey == null ? -1 : aKey - bKey;
    });
}

// 安全获取全局数据
export function getSafeData(dataName) {
    const fallback = dataName === "characters" ? [] : { records: [] };
    return typeof window[dataName] !== "undefined" ? window[dataName] : fallback;
}

// 依赖只在使用时加载；失败可再次尝试。
const scriptLoads = new Map();
export function loadScript(url) {
    if (scriptLoads.has(url)) return scriptLoads.get(url);
    const promise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = url;
        script.onload = resolve;
        script.onerror = () => { script.remove(); scriptLoads.delete(url); reject(new Error("组件加载失败")); };
        document.head.appendChild(script);
    });
    scriptLoads.set(url, promise);
    return promise;
}
