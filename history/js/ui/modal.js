// js/modal.js
import { readingContent } from "./reading-content.js";
import { escapeHtml, formatCalendarDate, calendarDateKey } from "../utils.js?v=20261120-frontend";
import {
    EXTERNAL_LINKS,
    safeHistoryData,
    safeExtraHistory,
    safeDramaHistory,
    safeCharacters,
    getAllGrades,
    ensureShortcuts,
    onModalOpen,
    closeModal,
    bindModalClose
} from "../core/common.js?v=20261120-frontend";

import { bindQuickEdit } from "./quick-edit.js?v=20261202-relations";

import { recordMatchesCharacter, formatNoteLines } from "../features/graph-data.js?v=20261202-relations";

ensureShortcuts();

// ---------- 史事全屏阅读层 ----------
export function getRecordModal() {
    const modalId = "recordModal";
    let modal = document.getElementById(modalId);
    if (!modal) {
        modal = document.createElement("div");
        modal.id = modalId;
        modal.className = "history-modal record-reader hidden";
        modal.innerHTML = `
            <header class="record-reader__toolbar">
                <div class="record-reader__toolbar-inner">
                    <button type="button" class="modal-close-btn record-reader__back" aria-label="返回"><span aria-hidden="true">←</span> 返回</button>
                    <span class="record-reader__label">史事详情</span>
                    <button type="button" class="quick-edit-trigger" id="recordQuickEdit" hidden>编辑史事</button>
                </div>
            </header>
            <div class="record-reader__scroll">
                <div class="record-reader__content">
                    <div id="readerVersions" class="record-reader__versions" role="tablist" aria-label="史事阅读版本" hidden></div>
                    <div id="modalDetailCard" class="detail-card"></div>
                    <div class="notes-section">
                        <h3>📌 史官注释</h3>
                        <div id="modalNotesContent" class="notes-content"></div>
                    </div>
                    <div class="related-chars-section">
                        <h3>👥 本卷相关人物</h3>
                        <div id="modalRelatedGrid" class="related-chars-grid"></div>
                    </div>
                    <div id="modalRelationsSection" class="related-chars-section" hidden>
                        <h3>🔗 相关史事</h3>
                        <div id="modalRelationsGrid" class="related-chars-grid"></div>
                    </div>
                    <div id="modalShareSection" style="text-align:center;margin-top:24px;">
                        <button id="shareRecordBtn" class="search-action-btn primary" style="display:inline-block;">📤 分享此篇</button>
                    </div>
                    <div id="modalCommentsContainer"></div>
                    <div class="footer-links">
                        <a class="footer-link" href="${EXTERNAL_LINKS.disclaimer}" target="_blank" rel="noopener noreferrer">📜 免责声明</a>
                        <a class="footer-link" href="joinus.html">🤝 加入我们</a>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        bindModalClose(modal, modalId);
    }
    return modal;
}

export function showRecordModal(record, { onClose, onRelatedRecord, onRelatedCharacter } = {}) {
    const modal = getRecordModal();
    const generation = (modal._recordGeneration || 0) + 1;
    modal._recordGeneration = generation;
    modal._onClose = () => { modal._recordGeneration += 1; onClose?.(); };
    modal._onRelatedRecord = onRelatedRecord;
    void bindQuickEdit(modal.querySelector("#recordQuickEdit"), "record", record);
    document.getElementById("modalDetailCard").innerHTML = `
        <h2>${escapeHtml(record.title)}</h2>
        ${formatCalendarDate(record.date) ? `<p>${formatCalendarDate(record.date)}</p>` : ""}
        <div class="content" data-record-body></div>
        <div class="honorific">${escapeHtml(record.honorific).replace(/\n/g, "<br>")}</div>
    `;
    document.querySelector("#modalDetailCard [data-record-body]").replaceChildren(readingContent(record.content));
    modal.dataset.recordId = String(record.id || "");
    const versionsBar = modal.querySelector("#readerVersions");
    if (versionsBar) { versionsBar.replaceChildren(); versionsBar.hidden = true; }
    const relationSection = modal.querySelector("#modalRelationsSection");
    if (relationSection) { relationSection.hidden = true; modal.querySelector("#modalRelationsGrid").replaceChildren(); }
    if (Number.isSafeInteger(Number(record.id)) && Number(record.id) > 0) void loadRecordAdditions(modal, record);
    const notesDiv = document.getElementById("modalNotesContent");
    const note = document.createElement("p");
    const lines = formatNoteLines(record.notes);
    note.textContent = lines || "暂无注释。";
    note.className = lines ? "note-lines" : "empty-notes";
    notesDiv.replaceChildren(note);
    const related = findRelatedCharacters(record);
    const grid = document.getElementById("modalRelatedGrid");
    if (related.length) {
        grid.innerHTML = "";
        related.forEach(char => {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "character-card";
            card.innerHTML = `<span class="char-name">${escapeHtml(char.name)}</span>
                ${char.nicknames?.length ? `<span class="char-nicknames">🏷️ ${char.nicknames.map(escapeHtml).join(" · ")}</span>` : ""}
                <span class="char-desc">${escapeHtml(char.desc)}</span>`;
            card.addEventListener("click", () => {
                if (onRelatedCharacter) { card.focus({ preventScroll: true }); onRelatedCharacter(char); }
                else { closeModal("recordModal"); showCharacterModal(char); }
            });
            grid.appendChild(card);
        });
    } else {
        grid.innerHTML = "<p class=\"empty-related\">未识别到相关人物。</p>";
    }

    // 分享按钮
    const shareBtn = document.getElementById("shareRecordBtn");
    if (shareBtn) {
        const newShareBtn = shareBtn.cloneNode(true);
        shareBtn.parentNode.replaceChild(newShareBtn, shareBtn);
        newShareBtn.addEventListener("click", () => {
            import("../features/share.js?v=20261120-frontend").then(m => m.shareRecord(record));
        });
    }

    // 雁过留声 · 评注
    const recordId = record.id || record.title;
    const commentsContainer = document.getElementById("modalCommentsContainer");
    if (commentsContainer) {
        import("../features/comments.js?v=20261120-frontend").then(m => m.renderComments(recordId, commentsContainer));
    }

    modal.classList.remove("hidden");
    onModalOpen("recordModal");
    modal.querySelector(".record-reader__back").setAttribute("aria-label", "返回");
    modal.querySelector(".record-reader__scroll").scrollTop = 0;
}

async function loadRecordAdditions(modal, record) {
    const generation = modal._recordGeneration;
    let relationRequest = 0;
    const current = () => generation === modal._recordGeneration && !modal.classList.contains("hidden");
    const api = window.siteAuth?.apiFetch;
    if (!api) return;
    const recordId = Number(record.id);
    try {
        const [versions, relations] = await Promise.all([
            api(`/records/${recordId}/versions`),
            api(`/records/${recordId}/relations`)
        ]);
        if (!current() || modal.dataset.recordId !== String(recordId)) return;
        if (Array.isArray(versions) && versions.length >= 1) {
            const bar = modal.querySelector("#readerVersions");
            const defaultVersionIndex = Math.max(0, versions.findIndex(version => version.is_default));
            const renderVersion = version => {
                const detail = modal.querySelector("#modalDetailCard");
                detail.innerHTML = `<h2>${escapeHtml(record.title)}${version.name === "原文" ? "" : ` · ${escapeHtml(version.name)}`}</h2>
                    ${formatCalendarDate(record.date) ? `<p>${formatCalendarDate(record.date)}</p>` : ""}
                    <div class="content" data-record-body></div>
                    ${version.commentary ? `<div class="honorific">${escapeHtml(version.commentary).replace(/\n/g, "<br>")}</div>` : ""}`;
                detail.querySelector("[data-record-body]").replaceChildren(readingContent(version.body));
                const notes = modal.querySelector("#modalNotesContent");
                const noteText = formatNoteLines(version.notes);
                const note = document.createElement("p");
                note.textContent = noteText || "暂无注释。";
                note.className = noteText ? "note-lines" : "empty-notes";
                notes.replaceChildren(note);
            };
            versions.forEach((version, index) => {
                const tab = document.createElement("button");
                tab.type = "button";
                tab.className = "record-reader__version-tab";
                tab.id = `readerVersionTab-${version.id}`;
                tab.setAttribute("role", "tab");
                tab.setAttribute("aria-controls", "modalDetailCard");
                tab.setAttribute("aria-selected", String(index === defaultVersionIndex));
                tab.tabIndex = index === defaultVersionIndex ? 0 : -1;
                tab.textContent = version.name;
                tab.addEventListener("click", () => {
                    bar.querySelectorAll('[role="tab"]').forEach(button => {
                        const active = button === tab;
                        button.setAttribute("aria-selected", String(active));
                        button.tabIndex = active ? 0 : -1;
                    });
                    renderVersion(version);
                });
                tab.addEventListener("keydown", event => {
                    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                    event.preventDefault();
                    const direction = event.key === "ArrowRight" ? 1 : -1;
                    const next = (index + direction + versions.length) % versions.length;
                    bar.querySelectorAll('[role="tab"]')[next]?.click();
                    bar.querySelectorAll('[role="tab"]')[next]?.focus();
                });
                bar.appendChild(tab);
            });
            bar.hidden = versions.length === 0;
            renderVersion(versions[defaultVersionIndex]);
        }
        if (Array.isArray(relations) && relations.length) {
            const section = modal.querySelector("#modalRelationsSection");
            const grid = modal.querySelector("#modalRelationsGrid");
            relations.forEach(relation => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "character-card";
                const title = document.createElement("span");
                title.className = "char-name";
                title.textContent = `${relation.relation_type} · ${relation.title}`;
                button.append(title);
                button.addEventListener("click", async () => {
                    const request = ++relationRequest;
                    try {
                        const target = await api(`/records/${relation.target_record_id}`);
                        if (!current() || modal.inert || request !== relationRequest) return;
                        if (modal._onRelatedRecord) modal._onRelatedRecord(target);
                        else { closeModal("recordModal"); showRecordModal(target); }
                    } catch { /* 目标可能刚被撤回；不显示隐藏内容 */ }
                });
                grid.appendChild(button);
            });
            section.hidden = false;
        }
    } catch { /* 公共静态回退记录没有数据库 ID，不影响旧阅读体验。 */ }
}

// ---------- 人物模态框 ----------
export function getCharacterModal() {
    const modalId = "characterModal";
    let modal = document.getElementById(modalId);
    if (!modal) {
        modal = document.createElement("div");
        modal.id = modalId;
        modal.className = "history-modal hidden";
        modal.innerHTML = `
            <div class="modal-overlay"></div>
            <div class="modal-container">
                <button class="modal-close-btn">✕</button>
                <div class="modal-content">
                    <div id="characterDetail" class="character-detail"></div>
                    <button type="button" class="quick-edit-trigger" id="characterQuickEdit" hidden>编辑人物</button>
                    <div class="related-records-section">
                        <h3>📖 出现的史事</h3>
                        <div id="relatedRecordsList" class="related-records-list"></div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        bindModalClose(modal, modalId);
    }
    return modal;
}

export function showCharacterModal(character, { onClose, onRelatedRecord } = {}) {
    const modal = getCharacterModal();
    modal._onClose = onClose;
    void bindQuickEdit(modal.querySelector("#characterQuickEdit"), "character", character);
    document.getElementById("characterDetail").innerHTML = `
        <h2>${escapeHtml(character.name)}</h2>
        <div class="char-info"><strong>性别：</strong>${escapeHtml(character.gender || "未知")}</div>
        <div class="char-info"><strong>第一次入史年龄：</strong>${escapeHtml(String(character.firstAge || "不详"))}</div>
        <div class="char-info"><strong>特征：</strong>${escapeHtml(character.traits || "无")}</div>
        <div class="char-desc-full">${escapeHtml(character.desc)}</div>
    `;
    const records = findRelatedRecords(character);
    const list = document.getElementById("relatedRecordsList");
    if (records.length) {
        list.innerHTML = "";
        records.forEach(r => {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "related-record-item";
            item.innerHTML = `<span class="record-title">${escapeHtml(r.title)}</span>`;
            item.addEventListener("click", () => {
                if (onRelatedRecord) onRelatedRecord(r);
                else { closeModal("characterModal"); showRecordModal(r); }
            });
            list.appendChild(item);
        });
    } else {
        list.innerHTML = "<p class=\"empty-related\">未发现相关史事。</p>";
    }
    modal.classList.remove("hidden");
    onModalOpen("characterModal");
}

// ---------- 辅助函数 ----------
function findRelatedRecords(character) {
    const all = [...safeHistoryData.records, ...safeExtraHistory.records, ...safeDramaHistory.records];
    return all.filter(record => recordMatchesCharacter(record, character));
}

function findRelatedCharacters(record) {
    return safeCharacters.filter(character => recordMatchesCharacter(record, character));
}

// ================== 搜索模态框 ==================
export function showSearchModal() {
    const modalId = "searchModal";
    let modal = document.getElementById(modalId);
    const globalDataSource = [...safeHistoryData.records, ...safeExtraHistory.records, ...safeDramaHistory.records];

    if (!modal) {
        modal = document.createElement("div");
        modal.id = modalId;
        modal.className = "history-modal search-modal hidden";
        modal.innerHTML = `
            <div class="modal-overlay"></div>
            <div class="modal-container">
                <button class="modal-close-btn">✕</button>
                <div class="modal-content">
                    <div class="search-modal-header">
                        <h3>🔍 史海钩沉</h3><p>搜索全部正史、外史与戏史；可按人物、时间或学期筛选。</p>
                        <div class="search-bar-inline">
                            <input type="text" id="innerSearchInput" aria-label="搜索史事关键词" class="inner-search-input" placeholder="输入关键词...">
                            <div class="search-actions">
                                <button id="innerSearchBtn" class="search-action-btn primary">搜索</button>
                                <button id="innerClearBtn" class="search-action-btn secondary">清除</button>
                            </div>
                        </div>
                        <div class="filter-group-modal" id="filterGroup">
                            <button class="filter-option active" aria-pressed="true" data-filter="all">全部</button>
                            <button class="filter-option" aria-pressed="false" data-filter="character">人物</button>
                            <button class="filter-option" aria-pressed="false" data-filter="date">时间</button>
                            <button class="filter-option" aria-pressed="false" data-filter="grade">年级</button>
                        </div>
                        <div id="characterSelectorContainer" class="character-selector hidden">
                            <select id="characterSelect" aria-label="筛选人物"></select>
                        </div>
                        <div id="dateRangeContainer" class="date-range-picker hidden">
                            <input type="date" id="startDate" aria-label="开始日期"> <span>至</span>
                            <input type="date" id="endDate" aria-label="结束日期">
                            <button class="clear-date-btn" id="clearDateBtn">清除</button>
                        </div>
                        <div id="gradeSelectorContainer" class="character-selector hidden">
                            <select id="gradeSelect" aria-label="筛选学期"></select>
                        </div>
                    </div>
                    <div class="search-results-area" id="searchResultsArea">
                        <p class="empty-notes">输入关键词开始搜索</p>
                    </div>
                    <div id="searchResultCount" role="status" aria-live="polite" style="text-align:right;margin-top:8px;font-size:0.85rem;color:var(--text-muted);"></div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        bindModalClose(modal, modalId);

        const innerInput = document.getElementById("innerSearchInput");
        const searchBtn = document.getElementById("innerSearchBtn");
        const clearBtn = document.getElementById("innerClearBtn");
        const resultCount = document.getElementById("searchResultCount");
        const filterOpts = modal.querySelectorAll(".filter-option");
        const charContainer = document.getElementById("characterSelectorContainer");
        const charSelect = document.getElementById("characterSelect");
        const dateContainer = document.getElementById("dateRangeContainer");
        const startDate = document.getElementById("startDate");
        const endDate = document.getElementById("endDate");
        const clearDateBtn = document.getElementById("clearDateBtn");
        const gradeContainer = document.getElementById("gradeSelectorContainer");
        const gradeSelect = document.getElementById("gradeSelect");
        const resultsArea = document.getElementById("searchResultsArea");

        let currentFilter = "all";

        const populateCharacters = () => {
            charSelect.innerHTML = "<option value=\"\">-- 选择人物 --</option>";
            [...safeCharacters].sort((a, b) => a.name.localeCompare(b.name)).forEach(c => {
                const opt = document.createElement("option");
                opt.value = c.name;
                opt.textContent = `${c.name} ${c.nicknames?.length ? "(" + c.nicknames.join("/") + ")" : ""}`;
                charSelect.appendChild(opt);
            });
        };
        populateCharacters();

        const populateGrades = () => {
            gradeSelect.innerHTML = "<option value=\"\">-- 选择年级 --</option>";
            const grades = getAllGrades();
            grades.forEach(grade => {
                const opt = document.createElement("option");
                opt.value = grade;
                opt.textContent = grade;
                gradeSelect.appendChild(opt);
            });
        };
        populateGrades();

        filterOpts.forEach(opt => {
            opt.addEventListener("click", () => {
                filterOpts.forEach(o => { o.classList.remove("active"); o.setAttribute("aria-pressed", "false"); });
                opt.classList.add("active");
                opt.setAttribute("aria-pressed", "true");
                currentFilter = opt.dataset.filter;
                charContainer.classList.toggle("hidden", currentFilter !== "character");
                dateContainer.classList.toggle("hidden", currentFilter !== "date");
                gradeContainer.classList.toggle("hidden", currentFilter !== "grade");
                if (currentFilter !== "date") { startDate.value = ""; endDate.value = ""; }
                if (currentFilter !== "character") charSelect.value = "";
                if (currentFilter !== "grade") gradeSelect.value = "";
            });
        });

        clearDateBtn.addEventListener("click", () => { startDate.value = ""; endDate.value = ""; });

        // 防抖工具
        let searchTimer = null;
        const debouncedSearch = () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(performSearch, 250);
        };

        const performSearch = () => {
            const keyword = innerInput.value.trim().toLowerCase();
            let results = [...globalDataSource];

            if (keyword) {
                results = results.filter(r =>
                    (r.title || "").toLowerCase().includes(keyword) ||
                    (r.content || "").toLowerCase().includes(keyword) ||
                    (r.honorific || "").toLowerCase().includes(keyword) ||
                    (r.notes || "").toLowerCase().includes(keyword)
                );
            }

            if (currentFilter === "character") {
                const selectedChar = charSelect.value;
                if (selectedChar) {
                    const charObj = safeCharacters.find(c => c.name === selectedChar);
                    if (charObj) {
                        results = results.filter(r => recordMatchesCharacter(r, charObj));
                    }
                }
            } else if (currentFilter === "date") {
                const start = calendarDateKey(startDate.value);
                const end = calendarDateKey(endDate.value);
                results = results.filter(r => {
                    if (!r.date) return false;
                    const d = calendarDateKey(r.date);
                    if (d == null) return false;
                    if (start && d < start) return false;
                    if (end && d > end) return false;
                    return true;
                });
            } else if (currentFilter === "grade") {
                const selectedGrade = gradeSelect.value;
                if (selectedGrade) results = results.filter(r => r.grade === selectedGrade);
            }

            renderSearchResults(results, keyword, resultsArea, resultCount);
        };

        searchBtn.addEventListener("click", performSearch);
        innerInput.addEventListener("input", debouncedSearch);
        innerInput.addEventListener("keypress", e => e.key === "Enter" && performSearch());
        clearBtn.addEventListener("click", () => {
            innerInput.value = "";
            clearTimeout(searchTimer);
            filterOpts.forEach(o => { o.classList.remove("active"); o.setAttribute("aria-pressed", "false"); });
            filterOpts[0].classList.add("active");
            filterOpts[0].setAttribute("aria-pressed", "true");
            currentFilter = "all";
            charContainer.classList.add("hidden");
            dateContainer.classList.add("hidden");
            gradeContainer.classList.add("hidden");
            charSelect.value = "";
            startDate.value = ""; endDate.value = "";
            gradeSelect.value = "";
            resultsArea.innerHTML = "<p class=\"empty-notes\">输入关键词开始搜索</p>";
            if (resultCount) resultCount.textContent = "";
        });
    }
    modal.classList.remove("hidden");
    onModalOpen(modalId);
    document.getElementById("innerSearchInput")?.focus();
}

function renderSearchResults(results, keyword, container, countEl) {
    if (countEl) {
        countEl.textContent = results.length ? `共找到 ${results.length} 条结果` : "";
    }
    if (!results.length) {
        container.innerHTML = "<p class=\"empty-notes\">未找到匹配记录</p>";
        return;
    }
    const highlight = (text) => {
        if (!keyword) return escapeHtml(text);
        const regex = new RegExp(`(${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
        return String(text || "").split(regex).map((part, index) => index % 2
            ? `<span class="search-highlight">${escapeHtml(part)}</span>` : escapeHtml(part)).join("");
    };
    container.innerHTML = "";
    results.forEach((r, idx) => {
        const div = document.createElement("button");
        div.type = "button";
        div.className = "result-item-compact";
        div.style.animationDelay = `${idx * 0.03}s`;
        const preview = String(r.content || "").replace(/\[[^\]]+\]/g, "").substring(0, 80) + "……";
        div.innerHTML = `
            <span class="result-title-compact">
                ${highlight(r.title)}
                <span class="result-grade-tag">${escapeHtml(r.grade || "")}</span>
            </span>
            <span class="result-preview">${highlight(preview)}</span>
        `;
        div.addEventListener("click", () => {
            closeModal("searchModal");
            showRecordModal(r);
        });
        container.appendChild(div);
    });
}

// ================== 随机品读模态框 ==================
export function showRandomModal() {
    const modalId = "randomModal";
    let modal = document.getElementById(modalId);
    const globalDataSource = [...safeHistoryData.records, ...safeExtraHistory.records, ...safeDramaHistory.records];

    if (!modal) {
        modal = document.createElement("div");
        modal.id = modalId;
        modal.className = "history-modal random-modal hidden";
        modal.innerHTML = `
            <div class="modal-overlay"></div>
            <div class="modal-container">
                <button class="modal-close-btn">✕</button>
                <div class="modal-content">
                    <h3 style="color:var(--accent);">🎲 随机品读</h3>
                    <div class="random-filter-bar">
                        <button class="filter-option active" aria-pressed="true" data-random-filter="all">全部</button>
                        <button class="filter-option" aria-pressed="false" data-random-filter="character">按人物</button>
                        <button class="filter-option" aria-pressed="false" data-random-filter="date">按时间段</button>
                        <button class="filter-option" aria-pressed="false" data-random-filter="grade">按年级</button>
                    </div>
                    <div id="randomCharSelectContainer" class="character-selector hidden">
                        <select id="randomCharSelect" aria-label="随机品读人物"></select>
                    </div>
                    <div id="randomDateContainer" class="random-date-range hidden">
                        <div class="date-range-picker">
                            <input type="date" id="randomStartDate" aria-label="随机品读开始日期"> <span>至</span>
                            <input type="date" id="randomEndDate" aria-label="随机品读结束日期">
                            <button class="clear-date-btn" id="randomClearDate">清除</button>
                        </div>
                    </div>
                    <div id="randomGradeContainer" class="character-selector hidden">
                        <select id="randomGradeSelect" aria-label="随机品读学期"></select>
                    </div>
                    <div class="random-actions">
                        <button id="randomRollBtn" class="random-roll-btn">🎲 摇一签</button>
                    </div>
                    <div id="randomRecordDisplay" class="random-record-display">
                        <p class="empty-notes">点击「摇一签」开始</p>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        const closeModal = bindModalClose(modal, modalId, () => {
            abortController.abort();
            const rollBtn = document.getElementById("randomRollBtn");
            if (rollBtn) rollBtn.classList.remove("rolling");
        });

        const filterOpts = modal.querySelectorAll("[data-random-filter]");
        const charDiv = document.getElementById("randomCharSelectContainer");
        const charSelect = document.getElementById("randomCharSelect");
        const dateDiv = document.getElementById("randomDateContainer");
        const startDate = document.getElementById("randomStartDate");
        const endDate = document.getElementById("randomEndDate");
        const clearDate = document.getElementById("randomClearDate");
        const gradeDiv = document.getElementById("randomGradeContainer");
        const gradeSelect = document.getElementById("randomGradeSelect");
        const rollBtn = document.getElementById("randomRollBtn");
        const displayDiv = document.getElementById("randomRecordDisplay");

        let currentRandomFilter = "all";
        let abortController = new AbortController();

        [...safeCharacters].sort((a, b) => a.name.localeCompare(b.name)).forEach(c => {
            const opt = document.createElement("option");
            opt.value = c.name;
            opt.textContent = `${c.name} ${c.nicknames?.length ? "(" + c.nicknames.join("/") + ")" : ""}`;
            charSelect.appendChild(opt);
        });

        const populateGrades = () => {
            gradeSelect.innerHTML = "<option value=\"\">-- 选择年级 --</option>";
            getAllGrades().forEach(grade => {
                const opt = document.createElement("option");
                opt.value = grade;
                opt.textContent = grade;
                gradeSelect.appendChild(opt);
            });
        };
        populateGrades();

        filterOpts.forEach(opt => {
            opt.addEventListener("click", () => {
                filterOpts.forEach(o => { o.classList.remove("active"); o.setAttribute("aria-pressed", "false"); });
                opt.classList.add("active");
                opt.setAttribute("aria-pressed", "true");
                currentRandomFilter = opt.dataset.randomFilter;
                charDiv.classList.toggle("hidden", currentRandomFilter !== "character");
                dateDiv.classList.toggle("hidden", currentRandomFilter !== "date");
                gradeDiv.classList.toggle("hidden", currentRandomFilter !== "grade");
                if (currentRandomFilter !== "date") { startDate.value = ""; endDate.value = ""; }
                if (currentRandomFilter !== "character") charSelect.value = "";
                if (currentRandomFilter !== "grade") gradeSelect.value = "";
            });
        });
        clearDate.addEventListener("click", () => { startDate.value = ""; endDate.value = ""; });

        const doRoll = () => {
            abortController.abort();
            abortController = new AbortController();
            const signal = abortController.signal;

            let pool = [...globalDataSource];
            if (currentRandomFilter === "character") {
                const sel = charSelect.value;
                if (!sel) { alert("请选择人物"); return; }
                const charObj = safeCharacters.find(c => c.name === sel);
                if (charObj) {
                    pool = pool.filter(r => recordMatchesCharacter(r, charObj));
                }
            } else if (currentRandomFilter === "date") {
                const start = startDate.value;
                const end = endDate.value;
                if (!start || !end) { alert("请选择完整时间段"); return; }
                const startD = calendarDateKey(start);
                const endD = calendarDateKey(end);
                pool = pool.filter(r => {
                    if (!r.date) return false;
                    const d = calendarDateKey(r.date);
                    return d != null && d >= startD && d <= endD;
                });
            } else if (currentRandomFilter === "grade") {
                const sel = gradeSelect.value;
                if (!sel) { alert("请选择年级"); return; }
                pool = pool.filter(r => r.grade === sel);
            }

            if (!pool.length) {
                displayDiv.innerHTML = "<p class=\"empty-notes\">无符合条件的记录</p>";
                return;
            }

            rollBtn.classList.add("rolling");
            rollBtn.textContent = "🎲 摇签中…";
            displayDiv.innerHTML = "<div class=\"random-loading\">🎲 摇签中...</div>";

            setTimeout(() => {
                if (signal.aborted) return;
                const rec = pool[Math.floor(Math.random() * pool.length)];
                displayDiv.innerHTML = `
                    <h4>${escapeHtml(rec.title)}</h4>
                    <div class="content" data-record-body></div>
                    <div class="honorific">${escapeHtml(rec.honorific)}</div>
                    <button type="button" class="search-action-btn primary">阅读全文</button>
                `;
                displayDiv.querySelector("[data-record-body]").replaceChildren(readingContent(rec.content));
                const onClick = () => {
                    closeModal();
                    showRecordModal(rec);
                };
                displayDiv.querySelector("button").addEventListener("click", onClick, { signal });
                rollBtn.classList.remove("rolling");
                rollBtn.textContent = "🎲 再来一篇";
            }, 300);
        };
        rollBtn.addEventListener("click", doRoll);
        modal._abortController = abortController;
    }
    const displayDiv = document.getElementById("randomRecordDisplay");
    displayDiv.innerHTML = "<p class=\"empty-notes\">点击「摇一签」开始</p>";
    displayDiv.style.cursor = "default";
    const rollBtn = document.getElementById("randomRollBtn");
    if (rollBtn) {
        rollBtn.classList.remove("rolling");
        rollBtn.textContent = "🎲 摇一签";
    }
    modal.classList.remove("hidden");
    onModalOpen(modalId);
}
