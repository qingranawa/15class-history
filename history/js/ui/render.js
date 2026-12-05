// js/render.js
import { escapeHtml, formatCalendarDate } from "../utils.js?v=20261120-frontend";
import { showRecordModal } from "./modal.js?v=20261205-record-version-tabs";

export const EMPTY_RECORDS_MESSAGE = "暂无史事记录";

let previewObserver;

export function stopPreviewObservation() {
    previewObserver?.disconnect();
    previewObserver = null;
}

function observePreviews(container) {
    const previews = container.querySelectorAll(".content-preview-text");
    const update = text => {
        const preview = text.parentElement;
        if (preview) preview.classList.toggle("is-overflowing", text.scrollHeight > preview.clientHeight + 1);
    };
    if (typeof ResizeObserver === "function") {
        previewObserver = new ResizeObserver(entries => {
            entries.forEach(entry => update(entry.target));
        });
        previews.forEach(text => previewObserver.observe(text));
    }
    requestAnimationFrame(() => previews.forEach(update));
}

function showLoading(container) {
    container.innerHTML = `
        <div class="loading-skeleton">
            <div class="skeleton-card"></div>
            <div class="skeleton-card"></div>
            <div class="skeleton-card"></div>
        </div>
    `;
}

function showEmpty(container, message = "暂无记录") {
    container.innerHTML = `<div class="error-state">📭 ${escapeHtml(message)}</div>`;
}

function showError(container, message = "加载失败，请刷新重试") {
    container.innerHTML = `<div class="error-state">⚠️ ${escapeHtml(message)}</div>`;
}

export function renderCards(records, container) {
    stopPreviewObservation();
    try {
        if (!Array.isArray(records)) throw new Error("数据格式错误");

        // 空数据直接显示提示，不显示骨架屏
        if (records.length === 0) {
            showEmpty(container, EMPTY_RECORDS_MESSAGE);
            return;
        }

        // 直接渲染，不经过骨架屏，避免闪烁
        container.innerHTML = "";
        const timeline = document.createElement("ul");
        timeline.className = "timeline";
        container.appendChild(timeline);

        // 直接使用传进来的顺序（由 controls.js 的 sortRecords 处理）
        records.forEach(record => {
            const li = document.createElement("li");
            li.className = "timeline-event";
            const icon = document.createElement("span");
            icon.setAttribute("aria-hidden", "true");
            icon.className = "timeline-event-icon";
            li.appendChild(icon);
            const copyDiv = document.createElement("button");
            copyDiv.type = "button";
            copyDiv.className = "timeline-event-copy";

            let dateHtml = "";
            if (record.date) {
                const formattedDate = formatCalendarDate(record.date);
                if (formattedDate) dateHtml = `<span class="timeline-event-thumbnail">📅 ${formattedDate}</span>`;
            }

            const plainContent = String(record.content || "").replace(/\[\/?(?:b|l|=|poem)\]/g, "");
            const contentHtml = escapeHtml(plainContent);
            const titleHtml = escapeHtml(record.title || "无标题");
            const honorificHtml = escapeHtml(record.honorific || "").replace(/\n/g, "<br>");

            copyDiv.innerHTML = `
                ${dateHtml}
                <span class="timeline-title" role="heading" aria-level="2">${titleHtml}</span>
                <span class="content"><span class="content-preview-text">${contentHtml}</span></span>
                <span class="honorific">${honorificHtml}</span>
                <span class="read-more">阅读全文 →</span>
            `;

            copyDiv.addEventListener("click", (e) => {
                e.stopPropagation();
                showRecordModal(record);
            });

            li.appendChild(copyDiv);
            timeline.appendChild(li);
        });
        observePreviews(container);
    } catch (error) {
        console.error("渲染卡片失败:", error);
        showError(container);
    }
}

export function renderCharactersGrid(charactersData, container, onClickCallback) {
    stopPreviewObservation();
    showLoading(container);
    try {
        if (!Array.isArray(charactersData)) throw new Error("人物数据格式错误");
        container.innerHTML = "";
        const grid = document.createElement("div");
        grid.className = "characters-grid";
        container.appendChild(grid);

        charactersData.forEach(char => {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "character-card";
            const nicknamesHtml = char.nicknames && char.nicknames.length
                ? `<span class="char-nicknames">🏷️ ${char.nicknames.map(escapeHtml).join(" · ")}</span>`
                : "";
            card.innerHTML = `
                <span class="char-name">${escapeHtml(char.name)}</span>
                ${nicknamesHtml}
                <span class="char-desc">${escapeHtml(char.desc)}</span>
            `;
            card.addEventListener("click", () => onClickCallback(char));
            grid.appendChild(card);
        });
    } catch (error) {
        console.error("渲染人物网格失败:", error);
        showError(container);
    }
}