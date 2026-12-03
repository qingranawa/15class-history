const editorialParams = new URLSearchParams(window.location.search);
window.editorialEntryAllowed = editorialParams.get("embedded") === "1" || editorialParams.get("own") === "1";

if (!window.editorialEntryAllowed) window.location.replace("index.html");
