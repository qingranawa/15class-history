import { renderReadingSection, disposeReadingSection } from "../features/reading-sections.js?v=20261205-desktop-filter";
// js/controls.js
/* global historyData, extraHistory, dramaHistory, characters */
import { recordMatchesCharacter } from "../features/graph-data.js?v=20261202-relations";
import { calendarDateKey } from "../utils.js?v=20261120-frontend";
import { renderCards, renderCharactersGrid, stopPreviewObservation } from "../ui/render.js?v=20261205-record-version-tabs";
import { showCharacterModal, showSearchModal, showRandomModal } from "../ui/modal.js?v=20261205-record-version-tabs";
import { initCardAnimations, addHonorificEffects, triggerViewEnter } from "../effects/animations.js?v=20261120-frontend";

export let currentDisplay = "zhengshi";
export let currentGrade = "";
export let currentLayout = "timeline"; // 'timeline' | 'grid'

const DEFAULT_GRADE = "八上";
const LATEST_COUNT = 10;
const VALID_GRADES = ["七上", "七下", "八上", "八下", "九上", "九下"];

function getDefaultGrade() {
    const configuredGrade = window.historyDefaultGrade;
    return VALID_GRADES.includes(configuredGrade) ? configuredGrade : DEFAULT_GRADE;
}
// ---------- 人物排序状态 ----------
export let currentCharacterSort = {
    type: "popularity",  // 'popularity' | 'alphabet' | 'descLength'
    order: "desc"        // 'asc' | 'desc'
};

// ---------- 史事排序状态 ----------
export let currentRecordSort = {
    type: "date",         // 'date' | 'characters' | 'length'
    order: "asc"          // 'asc' | 'desc'
};

let gradeSubmenu, gradeBtns, zhengshiBtn, latestBtn, waishiBtn, xishiBtn, charsBtn, statsBtn, grid, sortContainer;
let recordSortContainer, statsContainer, graphToggleContainer;

// ---------- URL 状态管理 ----------
let historyReady = false;
let restoringHistory = false;
function updateURLParams() {
    const url = new URL(window.location);
    if (currentDisplay === "grade" && currentGrade) {
        url.searchParams.set("view", "grade");
        url.searchParams.set("grade", currentGrade);
    } else if (currentDisplay === "zhengshi") {
        url.searchParams.set("view", "zhengshi");
        url.searchParams.delete("grade");
    } else if (currentDisplay === "latest") {
        url.searchParams.set("view", "latest");
        url.searchParams.delete("grade");
    } else if (currentDisplay === "waishi") {
        url.searchParams.set("view", "waishi");
        url.searchParams.delete("grade");
    } else if (currentDisplay === "xishi") {
        url.searchParams.set("view", "xishi");
        url.searchParams.delete("grade");
    } else if (currentDisplay === "characters") {
        url.searchParams.set("view", "characters");
        url.searchParams.delete("grade");
        url.searchParams.set("sort", currentCharacterSort.type);
        url.searchParams.set("order", currentCharacterSort.order);
    } else if (["biographies", "committee", "timeline", "topics"].includes(currentDisplay)) {
        url.searchParams.set("view", currentDisplay);
        url.searchParams.delete("grade");
    } else if (currentDisplay === "stats") {
        url.searchParams.set("view", "stats");
        url.searchParams.delete("grade");
    }
    if (currentDisplay !== "characters") { url.searchParams.delete("sort"); url.searchParams.delete("order"); }
    if (["grade", "zhengshi", "waishi", "xishi"].includes(currentDisplay)) {
        url.searchParams.set("recordSort", currentRecordSort.type);
        url.searchParams.set("recordOrder", currentRecordSort.order);
    } else { url.searchParams.delete("recordSort"); url.searchParams.delete("recordOrder"); }
    if (currentLayout === "grid") url.searchParams.set("layout", "grid");
    else url.searchParams.delete("layout");
    if (restoringHistory) return;
    if (url.searchParams.get("view") !== new URL(location.href).searchParams.get("view")) {
        for (const key of ["reading", "readingId", "readingRecord", "readingPerson"]) url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history[historyReady ? "pushState" : "replaceState"](null, "", url);
}

function restoreFromURL() {
    const params = new URLSearchParams(window.location.search);
    const view = params.get("view");
    const grade = params.get("grade");
    const sort = params.get("sort");
    const order = params.get("order");

    const recordSort = params.get("recordSort");
    const recordOrder = params.get("recordOrder");
    currentRecordSort.type = ["date", "characters", "length"].includes(recordSort) ? recordSort : "date";
    currentRecordSort.order = ["asc", "desc"].includes(recordOrder) ? recordOrder : "asc";
    currentCharacterSort.type = ["popularity", "alphabet", "descLength"].includes(sort) ? sort : "popularity";
    currentCharacterSort.order = ["asc", "desc"].includes(order) ? order : "desc";
    currentLayout = params.get("layout") === "grid" ? "grid" : "timeline";
    updateLayoutToggleUI();

    if (["biographies", "committee", "timeline", "topics"].includes(view)) return { view };
    if (view === "grade" && VALID_GRADES.includes(grade)) {
        return { view: "grade", grade };
    } else if (view === "zhengshi") {
        return { view: "zhengshi" };
    } else if (view === "latest") {
        return { view: "latest" };
    } else if (view === "waishi") {
        return { view: "waishi" };
    } else if (view === "xishi") {
        return { view: "xishi" };
    } else if (view === "characters") {
        return { view: "characters" };
    } else if (view === "stats") {
        return { view: "stats" };
    }
    return null;
}

// ---------- 更新搜索触发框提示 ----------
function updateSearchTriggerPlaceholder() {
    const count = (historyData.records || []).length + (extraHistory?.records || []).length + (dramaHistory?.records || []).length;
    const placeholder = document.querySelector(".search-placeholder");
    if (placeholder) placeholder.textContent = `搜索全部 ${count} 条史事`;
}

function initDOMElements() {
    gradeSubmenu = document.getElementById("gradeSubmenu");
    gradeBtns = document.querySelectorAll(".grade-btn");
    zhengshiBtn = document.querySelector(".extra-btn[data-type=\"zhengshi\"]");
    latestBtn = document.querySelector(".extra-btn[data-type=\"latest\"]");
    waishiBtn = document.querySelector(".extra-btn[data-type=\"waishi\"]");
    xishiBtn = document.querySelector(".extra-btn[data-type=\"xishi\"]");
    charsBtn = document.querySelector(".extra-btn[data-type=\"characters\"]");
    statsBtn = document.querySelector(".extra-btn[data-type=\"stats\"]");
    grid = document.getElementById("chronicleGrid");
    sortContainer = document.getElementById("characterSortContainer");
    recordSortContainer = document.getElementById("recordSortContainer");
    statsContainer = document.getElementById("statsContainer");
    graphToggleContainer = document.getElementById("graphToggleContainer");
}

function setActiveMain(activeBtn) {
    document.querySelectorAll(".extra-btn").forEach(button => {
        const active = button === activeBtn;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
}
function setActiveGrade(grade) {
    gradeBtns.forEach(btn => btn.classList.toggle("active", btn.dataset.grade === grade));
}
function showGradeSubmenu(show) {
    gradeSubmenu.classList.toggle("hidden", !show);
}
function refreshUI() {
    const heroLabel = document.querySelector(".hero__aside-label");
    if (heroLabel) heroLabel.textContent = ["biographies", "committee", "timeline", "topics"].includes(currentDisplay) ? "当前栏目" : "当前卷";
    const hero = document.getElementById("heroDefaultGrade");
    if (hero) hero.textContent = ({ grade: currentGrade, zhengshi: "全部正史", latest: "最新史事", waishi: "外史", xishi: "戏史", characters: "人物", stats: "统计", biographies: "列传", committee: "委员会史", timeline: "大事年表", topics: "专题史" })[currentDisplay] || "班史";
    const filterCurrent = document.getElementById("viewFilterCurrent");
    if (filterCurrent) filterCurrent.textContent = currentDisplay === "grade" ? `正史 · ${currentGrade}` : hero?.textContent || "班史";
    const random = document.getElementById("randomBtn");
    if (random) random.hidden = !["zhengshi", "grade", "latest", "waishi", "xishi"].includes(currentDisplay);
    initCardAnimations();
    addHonorificEffects();
    updateSearchTriggerPlaceholder();
    applyTimelineLayout();
    // 触发内容区入场动画
    if (grid && !grid.classList.contains("characters-mode")) {
        triggerViewEnter(grid);
    } else if (grid) {
        triggerViewEnter(grid);
    }
}

// ---------- 史事排序逻辑 ----------
function sortRecords(records) {
    if (!Array.isArray(records) || records.length === 0) return records;
    const sorted = [...records];
    const type = currentRecordSort.type;
    const order = currentRecordSort.order;

    sorted.sort((a, b) => {
        let valA, valB;
        if (type === "date") {
            valA = calendarDateKey(a.date);
            valB = calendarDateKey(b.date);
            if (valA == null) return valB == null ? 0 : 1;
            if (valB == null) return -1;
        } else if (type === "characters") {
            const allChars = typeof characters !== "undefined" ? characters : [];
            const countMatches = record => allChars.filter(c => recordMatchesCharacter(record, c)).length;
            valA = countMatches(a);
            valB = countMatches(b);
        } else { // length
            valA = (a.content || "").length;
            valB = (b.content || "").length;
        }
        return order === "asc" ? valA - valB : valB - valA;
    });
    return sorted;
}

function updateRecordSortControlsUI() {
    const sortSelect = document.getElementById("recordSortSelect");
    const orderBtn = document.getElementById("recordSortOrderBtn");
    if (sortSelect) sortSelect.value = currentRecordSort.type;
    if (orderBtn) orderBtn.textContent = currentRecordSort.order === "asc" ? "↑ 升序" : "↓ 降序";
}

function initRecordSortControls() {
    if (!recordSortContainer) return;
    const sortSelect = document.getElementById("recordSortSelect");
    const orderBtn = document.getElementById("recordSortOrderBtn");

    sortSelect?.addEventListener("change", (e) => {
        currentRecordSort.type = e.target.value;
        reRenderCurrentView();
        updateURLParams();
    });

    orderBtn?.addEventListener("click", () => {
        currentRecordSort.order = currentRecordSort.order === "asc" ? "desc" : "asc";
        orderBtn.textContent = currentRecordSort.order === "asc" ? "↑ 升序" : "↓ 降序";
        reRenderCurrentView();
        updateURLParams();
    });
}

function reRenderCurrentView() {
    if (currentDisplay === "zhengshi") {
        renderCards(sortRecords(historyData.records), grid);
    } else if (currentDisplay === "grade") {
        const filtered = historyData.records.filter(r => r.grade === currentGrade);
        renderCards(sortRecords(filtered), grid);
    } else if (currentDisplay === "latest") {
        switchToLatest();
    } else if (currentDisplay === "waishi") {
        renderCards(sortRecords(extraHistory?.records || []), grid);
    } else if (currentDisplay === "xishi") {
        renderCards(sortRecords(dramaHistory?.records || []), grid);
    }
    refreshUI();
}

// ---------- 布局切换 ----------
function applyTimelineLayout() {
    const timeline = grid.querySelector(".timeline");
    if (!timeline) return;
    if (currentLayout === "grid") {
        timeline.classList.add("grid-mode");
    } else {
        timeline.classList.remove("grid-mode");
    }
}

function updateLayoutToggleUI() {
    const btn = document.getElementById("layoutToggleBtn");
    if (!btn) return;
    const isGrid = currentLayout === "grid";
    btn.classList.toggle("active", isGrid);
    btn.setAttribute("aria-pressed", String(isGrid));
    btn.title = isGrid ? "切换到单排" : "切换到双排";
    btn.innerHTML = isGrid ? "⊞ 单排" : "⊞ 双排";
}

function initLayoutToggle() {
    const btn = document.getElementById("layoutToggleBtn");
    if (!btn) return;
    btn.addEventListener("click", () => {
        currentLayout = currentLayout === "grid" ? "timeline" : "grid";
        updateLayoutToggleUI();
        applyTimelineLayout();
        updateURLParams();
    });
}

// ---------- 统计视图 ----------
function hideAllExtra() {
    if (statsContainer) statsContainer.classList.add("hidden");
    if (graphToggleContainer) graphToggleContainer.classList.add("hidden");
    if (recordSortContainer) recordSortContainer.classList.add("hidden");
    if (sortContainer) sortContainer.classList.add("hidden");
}

export function switchToStats() {
    disposeReadingSection();
    stopPreviewObservation();
    currentDisplay = "stats";
    grid.classList.remove("characters-mode");
    grid.innerHTML = "";
    showGradeSubmenu(false);
    hideAllExtra();
    if (statsContainer) {
        statsContainer.classList.remove("hidden");
        triggerViewEnter(statsContainer);
    }
    // 导入并渲染统计
    import("../features/stats.js?v=20261202-relations").then(m => m.renderStats());
    updateURLParams();
    refreshUI();
}

function switchToReading(view) {
    disposeReadingSection();
    stopPreviewObservation();
    currentDisplay = view;
    hideAllExtra();
    showGradeSubmenu(false);
    grid.classList.remove("characters-mode");
    grid.innerHTML = "";
    updateURLParams();
    refreshUI();
    renderReadingSection(view, grid, () => currentDisplay === view);
}

// ---------- 视图切换 ----------
export function switchToLatest() {
    disposeReadingSection();
    currentDisplay = "latest";
    hideAllExtra();
    // 收集所有正史记录，按日期降序取最新 N 条
    const allRecords = historyData.records.filter(r => r.date);
    const dateDesc = (a, b) => (calendarDateKey(b.date) ?? 0) - (calendarDateKey(a.date) ?? 0) || 0;
    const latest = [...allRecords].sort(dateDesc).slice(0, LATEST_COUNT);
    renderCards(latest, grid);
    grid.classList.remove("characters-mode");
    showGradeSubmenu(false);
    updateURLParams();
    refreshUI();
}

export function switchToZhengshi() {
    disposeReadingSection();
    currentDisplay = "zhengshi";
    hideAllExtra();
    renderCards(sortRecords(historyData.records), grid);
    grid.classList.remove("characters-mode");
    showGradeSubmenu(true);
    gradeBtns.forEach(b => b.classList.remove("active"));
    if (recordSortContainer) recordSortContainer.classList.remove("hidden");
    updateRecordSortControlsUI();
    updateURLParams();
    refreshUI();
}
export function switchToGrade(grade) {
    disposeReadingSection();
    currentDisplay = "grade";
    currentGrade = grade;
    hideAllExtra();
    const filtered = historyData.records.filter(r => r.grade === grade);
    renderCards(sortRecords(filtered), grid);
    grid.classList.remove("characters-mode");
    showGradeSubmenu(true);
    setActiveGrade(grade);
    if (recordSortContainer) recordSortContainer.classList.remove("hidden");
    updateRecordSortControlsUI();
    updateURLParams();
    refreshUI();
}
export function switchToWaishi() {
    disposeReadingSection();
    currentDisplay = "waishi";
    hideAllExtra();
    renderCards(sortRecords(extraHistory?.records || []), grid);
    grid.classList.remove("characters-mode");
    showGradeSubmenu(false);
    if (recordSortContainer) recordSortContainer.classList.remove("hidden");
    updateRecordSortControlsUI();
    updateURLParams();
    refreshUI();
}
export function switchToXishi() {
    disposeReadingSection();
    currentDisplay = "xishi";
    hideAllExtra();
    renderCards(sortRecords(dramaHistory?.records || []), grid);
    grid.classList.remove("characters-mode");
    showGradeSubmenu(false);
    if (recordSortContainer) recordSortContainer.classList.remove("hidden");
    updateRecordSortControlsUI();
    updateURLParams();
    refreshUI();
}

// 人物排序逻辑
export function getSortedCharacters() {
    const chars = [...(characters || [])];
    const type = currentCharacterSort.type;
    const order = currentCharacterSort.order;

    const getRelatedCount = (char) => {
        const allRecords = [...historyData.records, ...(extraHistory?.records || []), ...(dramaHistory?.records || [])];
        return allRecords.filter(r => recordMatchesCharacter(r, char)).length;
    };

    const sorted = chars.sort((a, b) => {
        let valA, valB;
        if (type === "popularity") {
            valA = getRelatedCount(a);
            valB = getRelatedCount(b);
        } else if (type === "alphabet") {
            valA = a.name.toLowerCase();
            valB = b.name.toLowerCase();
        } else { // descLength
            valA = (a.desc || "").length;
            valB = (b.desc || "").length;
        }

        if (typeof valA === "string") {
            return order === "asc" ? valA.localeCompare(valB) : valB.localeCompare(valA);
        } else {
            return order === "asc" ? valA - valB : valB - valA;
        }
    });
    return sorted;
}

export function switchToCharacters() {
    disposeReadingSection();
    currentDisplay = "characters";
    hideAllExtra();
    const sortedChars = getSortedCharacters();
    renderCharactersGrid(sortedChars, grid, char => showCharacterModal(char));
    grid.classList.add("characters-mode");
    showGradeSubmenu(false);
    if (sortContainer) sortContainer.classList.remove("hidden");
    if (graphToggleContainer) graphToggleContainer.classList.remove("hidden");
    updateURLParams();
    refreshUI();
    updateSortControlsUI();
    triggerViewEnter(grid);
}

// 更新排序下拉菜单的显示状态
function updateSortControlsUI() {
    const sortSelect = document.getElementById("characterSortSelect");
    const orderBtn = document.getElementById("characterSortOrderBtn");
    if (sortSelect) {
        sortSelect.value = currentCharacterSort.type;
    }
    if (orderBtn) {
        orderBtn.textContent = currentCharacterSort.order === "asc" ? "↑ 升序" : "↓ 降序";
    }
}

// 绑定人物排序控件事件
function initCharacterSortControls() {
    if (!sortContainer) return;

    const sortSelect = document.getElementById("characterSortSelect");
    const orderBtn = document.getElementById("characterSortOrderBtn");

    sortSelect?.addEventListener("change", (e) => {
        currentCharacterSort.type = e.target.value;
        if (currentDisplay === "characters") {
            switchToCharacters(); // 重新渲染
        }
        updateURLParams();
    });

    orderBtn?.addEventListener("click", () => {
        currentCharacterSort.order = currentCharacterSort.order === "asc" ? "desc" : "asc";
        if (currentDisplay === "characters") {
            switchToCharacters();
        }
        updateURLParams();
        orderBtn.textContent = currentCharacterSort.order === "asc" ? "↑ 升序" : "↓ 降序";
    });
}

// ---------- 初始化控制 ----------
export function initControls() {
    initDOMElements();
    const filter = document.getElementById("viewFilter");
    const filterToggle = document.getElementById("viewFilterToggle");
    const desktopFilter = window.matchMedia("(min-width: 768px)");
    const syncFilterDisclosure = () => { filter.open = desktopFilter.matches; };
    syncFilterDisclosure();
    desktopFilter.addEventListener("change", syncFilterDisclosure);
    filter.addEventListener("click", event => {
        if (!desktopFilter.matches && event.target.closest(".extra-btn, .grade-btn")) {
            filter.open = false;
            filterToggle.focus();
        }
    });
    document.addEventListener("click", event => {
        if (!desktopFilter.matches && filter.open && !filter.contains(event.target)) filter.open = false;
    });
    filter.addEventListener("keydown", event => {
        if (event.key === "Escape" && filter.open && !desktopFilter.matches) {
            event.preventDefault();
            event.stopPropagation();
            filter.open = false;
            filterToggle.focus();
        }
    });
    initCharacterSortControls(); // 初始化人物排序控件
    initRecordSortControls();    // 初始化史事排序控件
    initLayoutToggle();          // 初始化布局切换

    zhengshiBtn.addEventListener("click", () => { setActiveMain(zhengshiBtn); switchToZhengshi(); });
    latestBtn.addEventListener("click", () => { setActiveMain(latestBtn); switchToLatest(); });
    gradeBtns.forEach(btn => {
        btn.addEventListener("click", () => { setActiveMain(zhengshiBtn); switchToGrade(btn.dataset.grade); });
    });
    waishiBtn.addEventListener("click", () => { setActiveMain(waishiBtn); switchToWaishi(); });
    xishiBtn.addEventListener("click", () => { setActiveMain(xishiBtn); switchToXishi(); });
    charsBtn.addEventListener("click", () => { setActiveMain(charsBtn); switchToCharacters(); });
    statsBtn.addEventListener("click", () => { setActiveMain(statsBtn); switchToStats(); });
    document.querySelectorAll(".extra-btn[data-type=biographies], .extra-btn[data-type=committee], .extra-btn[data-type=timeline], .extra-btn[data-type=topics]").forEach(button => button.addEventListener("click", () => { setActiveMain(button); switchToReading(button.dataset.type); }));

    // 关系图谱按钮
    const graphBtn = document.getElementById("graphToggleBtn");
    graphBtn?.addEventListener("click", () => {
        if (typeof window.showGraphModal === "function") {
            window.showGraphModal();
        } else {
            import("../features/graph.js?v=20261205-record-version-tabs").then(m => m.showGraphModal());
        }
    });

    applyURLState();
    historyReady = true;
    window.addEventListener("popstate", () => {
        const view = new URL(location.href).searchParams.get("view");
        // 同一阅读栏目内的详情前进/返回由阅读器处理，保留搜索、筛选及列表 DOM。
        if (view === currentDisplay && ["biographies", "committee", "timeline", "topics"].includes(view)) return;
        restoringHistory = true;
        try { applyURLState(); } finally { restoringHistory = false; }
    });
}

function applyURLState() {
    const restored = restoreFromURL();
    const view = restored?.view;
    setActiveMain(document.querySelector(`.extra-btn[data-type="${["biographies", "committee", "timeline", "topics"].includes(view) ? view : ""}"]`) || ({ latest: latestBtn, waishi: waishiBtn, xishi: xishiBtn, characters: charsBtn, stats: statsBtn })[view] || zhengshiBtn);
    if (["biographies", "committee", "timeline", "topics"].includes(view)) switchToReading(view);
    else if (view === "grade") switchToGrade(restored.grade);
    else if (view === "zhengshi") switchToZhengshi();
    else if (view === "latest") switchToLatest();
    else if (view === "waishi") switchToWaishi();
    else if (view === "xishi") switchToXishi();
    else if (view === "characters") switchToCharacters();
    else if (view === "stats") switchToStats();
    else switchToGrade(getDefaultGrade());
}

export function getCurrentDataSource() {
    if (currentDisplay === "zhengshi") return historyData.records;
    if (currentDisplay === "grade") return historyData.records.filter(r => r.grade === currentGrade);
    if (currentDisplay === "latest") return historyData.records.filter(r => r.date).sort((a, b) => (calendarDateKey(b.date) ?? 0) - (calendarDateKey(a.date) ?? 0)).slice(0, LATEST_COUNT);
    if (currentDisplay === "waishi") return extraHistory?.records || [];
    if (currentDisplay === "xishi") return dramaHistory?.records || [];
    return [];
}

export function initSearchTrigger() {
    const trigger = document.getElementById("searchTrigger");
    trigger?.addEventListener("click", () => {
        import("../ui/modal.js?v=20261205-record-version-tabs").then(m => m.showSearchModal());
    });
    updateSearchTriggerPlaceholder();
}

export function initRandomRead() {
    const btn = document.getElementById("randomBtn");
    btn?.addEventListener("click", () => {
        if (currentDisplay === "characters") {
            alert("人物视图暂不支持随机品读");
            return;
        }
        import("../ui/modal.js?v=20261205-record-version-tabs").then(m => m.showRandomModal());
    });
}
