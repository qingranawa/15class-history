const editorialParams = new URLSearchParams(window.location.search);
window.editorialEmbedded = editorialParams.get("embedded") === "1";
window.editorialOwnMode = !window.editorialEmbedded && editorialParams.get("own") === "1";
window.editorialEntryAllowed = window.editorialEmbedded || window.editorialOwnMode;

if (!window.editorialEntryAllowed) window.location.replace("index.html");
