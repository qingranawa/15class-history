// js/share.js — 分享卡片
/* global html2canvas */
import { escapeHtml, formatCalendarDate, loadScript } from "../utils.js?v=20261120-frontend";
import { readingContent } from "../ui/reading-content.js";

export async function shareRecord(record) {
    try { if (typeof html2canvas === "undefined") await loadScript("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"); }
    catch { alert("分享组件加载失败，请检查网络后重试。"); return; }
    const card = document.createElement("div");
    card.style.cssText = `
        width: 600px;
        padding: 40px;
        background: #f7f3eb;
        border: 1px solid #d9c9b9;
        border-radius: 20px;
        font-family: "Songti SC", "SimSun", serif;
        color: #25221e;
        position: fixed;
        left: -9999px;
        top: 0;
        z-index: -1;
    `;

    let dateHtml = "";
    if (record.date) {
        const date = formatCalendarDate(record.date);
        if (date) dateHtml = `<div style="color:#6b7380;font-size:0.8rem;margin-bottom:12px;">📅 ${date}</div>`;
    }

    const gradeTag = record.grade
        ? `<span style="display:inline-block;background:rgba(163,58,42,0.1);color:#9c3326;padding:2px 12px;border-radius:20px;font-size:0.75rem;margin-bottom:16px;">${escapeHtml(record.grade)}</span>`
        : "";

    card.innerHTML = `
        <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2rem;color:#9c3326;font-weight:600;letter-spacing:0.15em;margin-bottom:8px;">
                ${escapeHtml(record.title)}
            </div>
            ${gradeTag}
            ${dateHtml}
        </div>
        <div style="font-size:0.95rem;line-height:1.8;color:#25221e;text-align:justify;" data-share-body>
            ${Array.from(record.content || "").length > 1600 ? "<p>（内容节选，请打开班史阅读全文）</p>" : ""}
        </div>
        <div style="margin-top:24px;padding-top:16px;border-top:1px dashed #d9c9b9;text-align:right;color:#9c3326;font-size:0.85rem;">
            ${escapeHtml(record.honorific || "")}
        </div>
        <div style="margin-top:32px;padding-top:16px;border-top:1px solid #e1d6c9;text-align:center;color:#6b7380;font-size:0.75rem;">
            2025级15班 · 班级史记
        </div>
    `;
    card.querySelector("[data-share-body]").prepend(readingContent(Array.from(record.content || "").slice(0, 1600).join("")));

    document.body.appendChild(card);

    if (typeof html2canvas === "undefined") {
        card.remove();
        alert("html2canvas 加载中，请稍后再试");
        return;
    }

    html2canvas(card, {
        backgroundColor: "#f7f3eb",
        scale: 2,
        useCORS: true,
        logging: false
    }).then(canvas => {
        card.remove();
        canvas.toBlob(blob => {
            if (!blob) { alert("生成图片失败，请重试。"); return; }
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${record.title}_史记分享.png`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
    }).catch(err => {
        card.remove();
        console.error("分享卡片生成失败:", err);
        alert("生成分享卡片失败，请查看控制台错误");
    });
}
