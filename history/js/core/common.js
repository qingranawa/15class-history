// js/common.js
// 公共配置、全局状态、工具函数（供 modal.js 共享）
/* global historyData, extraHistory, dramaHistory, characters */

// ==================== 外部链接配置（请在此修改） ====================
export const EXTERNAL_LINKS = {
    disclaimer: "https://docs.qq.com/pdf/DR1pmTnV1QVZvbmdH"
};

// ==================== 人事负责人微信信息（请在此修改） ====================
export const CONTACT_PERSONS = [
    { name: "主任", wechat: "mojingran0109" },
    { name: "副主任", wechat: "H2816401189" }
];

// ==================== 安全获取全局数据 ====================
export const safeHistoryData = typeof historyData !== "undefined" ? historyData : { records: [] };
export const safeExtraHistory = typeof extraHistory !== "undefined" ? extraHistory : { records: [] };
export const safeDramaHistory = typeof dramaHistory !== "undefined" ? dramaHistory : { records: [] };
export const safeCharacters = typeof characters !== "undefined" ? characters : [];

// 获取所有年级（用于筛选下拉框）
export function getAllGrades() {
    const gradesSet = new Set();
    safeHistoryData.records.forEach(record => {
        if (record.grade) gradesSet.add(record.grade);
    });
    return Array.from(gradesSet).sort();
}

// ==================== 全局快捷键管理 ====================
const activeModals = [];

export function pushModal(modalId) {
    if (!activeModals.includes(modalId)) activeModals.push(modalId);
}

export function popModal(modalId) {
    const index = activeModals.indexOf(modalId);
    if (index !== -1) activeModals.splice(index, 1);
}

export function getTopModal() {
    return activeModals.length > 0 ? activeModals[activeModals.length - 1] : null;
}

export function closeTopModal() {
    const topId = getTopModal();
    if (!topId) return false;
    const modal = document.getElementById(topId);
    if (modal && !modal.classList.contains("hidden")) {
        const closeBtn = modal.querySelector(".modal-close-btn");
        if (closeBtn) closeBtn.click();
        return true;
    }
    popModal(topId);
    return false;
}

export function initGlobalShortcuts() {
    document.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "k") {
            e.preventDefault();
            const mainContent = document.getElementById("mainContent");
            if (mainContent && !mainContent.classList.contains("hidden")) {
                if (activeModals.length === 0) {
                    const trigger = document.getElementById("searchTrigger");
                    if (trigger) trigger.click();
                }
            }
        }
        if (e.key === "Escape") {
            if (closeTopModal()) e.preventDefault();
        }
    });
}

// 初始化快捷键（仅执行一次）
let shortcutsInitialized = false;
export function ensureShortcuts() {
    if (!shortcutsInitialized) {
        initGlobalShortcuts();
        shortcutsInitialized = true;
    }
}

// 对话框生命周期：同步关闭，避免依赖可能被禁用或取消的动画。
const modalTriggers = new Map();
let previousOverflow = "";
const previousInert = new Map();
const previousLayers = new Map();
function updateModalBackground() {
    // 绘制顺序与键盘焦点栈一致，避免受 DOM 创建顺序影响。
    for (const [element, original] of previousLayers) {
        if (!activeModals.includes(element.id)) { element.style.zIndex = original; previousLayers.delete(element); }
    }
    activeModals.forEach((id, index) => {
        const element = document.getElementById(id);
        if (!element) return;
        if (!previousLayers.has(element)) previousLayers.set(element, element.style.zIndex);
        element.style.zIndex = String(10000 + index * 10);
    });
    const top = document.getElementById(getTopModal());
    if (top) {
        for (const child of document.body.children) {
            if (!previousInert.has(child)) previousInert.set(child, { inert: child.inert, ariaHidden: child.getAttribute("aria-hidden") });
            child.inert = child !== top;
            if (child === top) child.removeAttribute("aria-hidden");
            else child.setAttribute("aria-hidden", "true");
        }
    } else {
        for (const [child, previous] of previousInert) {
            child.inert = previous.inert;
            if (previous.ariaHidden === null) child.removeAttribute("aria-hidden");
            else child.setAttribute("aria-hidden", previous.ariaHidden);
        }
        previousInert.clear();
    }
}
const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
export function onModalOpen(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    if (!activeModals.includes(modalId)) {
        modalTriggers.set(modalId, document.activeElement);
        if (!activeModals.length) previousOverflow = document.body.style.overflow;
        pushModal(modalId);
    }
    document.body.style.overflow = "hidden";
    updateModalBackground();
    modal.classList.remove("closing");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    const title = modal.querySelector("h2, h3");
    if (title) { if (!title.id) title.id = modalId + "Title"; modal.setAttribute("aria-labelledby", title.id); }
    else modal.setAttribute("aria-label", "对话框");
    const close = modal.querySelector(".modal-close-btn");
    if (close) close.setAttribute("aria-label", "关闭对话框");
    (modal.querySelector(focusableSelector) || modal).focus();
}
export function onModalClose(modalId) {
    popModal(modalId);
    if (!activeModals.length) document.body.style.overflow = previousOverflow;
    updateModalBackground();
    const trigger = modalTriggers.get(modalId);
    modalTriggers.delete(modalId);
    if (trigger && trigger.isConnected && typeof trigger.focus === "function") trigger.focus();
}
export function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal || modal.classList.contains("hidden")) return;
    modal.classList.add("hidden");
    modal.classList.remove("closing");
    onModalClose(modalId);
    modal._onClose?.();
}
export function bindModalClose(modal, modalId, closeCallback) {
    modal.tabIndex = -1;
    modal._onClose = closeCallback;
    const close = () => closeModal(modalId);
    modal.querySelector(".modal-overlay")?.addEventListener("click", close);
    modal.querySelector(".modal-close-btn")?.addEventListener("click", close);
    return close;
}
document.addEventListener("keydown", event => {
    if (event.key !== "Tab") return;
    const modal = document.getElementById(getTopModal());
    if (!modal) return;
    const items = [...modal.querySelectorAll(focusableSelector)].filter(el => el.getClientRects().length);
    if (!items.length) { event.preventDefault(); modal.focus(); return; }
    const first = items[0], last = items[items.length - 1];
    if (!modal.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});
