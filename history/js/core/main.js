// js/main.js
import { initControls, initRandomRead, initSearchTrigger } from "./controls.js?v=20261205-desktop-filter";
import { initBackToTop, initParallaxHeader } from "../effects/animations.js?v=20261120-frontend";
import { initStats } from "../features/stats.js?v=20261202-relations";
import { showGraphModal } from "../features/graph.js?v=20261202-relations";

function initHistory() {
    if (window._historyInitialized) return; // 避免重复执行
    if (typeof historyData === "undefined") {
        console.error("historyData 未定义");
        return;
    }
    initControls();
    initBackToTop();
    initRandomRead();
    initSearchTrigger();
    initParallaxHeader();
    initStats();
    window._historyInitialized = true;
}

window.initHistory = initHistory;
window.showGraphModal = showGraphModal;

// 处理数据加载和模块初始化先后顺序。
if (document.getElementById("mainContent") && !document.getElementById("mainContent").classList.contains("hidden")) {
    if (!window._historyInitialized) {
        initHistory();
    }
}
