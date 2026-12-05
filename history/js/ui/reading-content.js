// Parse source text into DOM nodes; generated markup is never parsed as text.
export function readingContent(value) {
    const input = String(value || "").replace(/\r\n?/g, "\n");
    const stack = [{ children: [] }];
    const tags = /\[(\/?)(b|l|=|poem)\]/g;
    let pos = 0, match;
    while ((match = tags.exec(input))) {
        stack[stack.length - 1].children.push(input.slice(pos, match.index));
        pos = tags.lastIndex;
        if (!match[1] && stack.length < 65) {
            stack.push({ tag: match[2], literal: match[0], children: [] });
        } else if (match[1] && stack.length > 1 && stack[stack.length - 1].tag === match[2]) {
            const node = stack.pop();
            stack[stack.length - 1].children.push(node);
        } else {
            stack[stack.length - 1].children.push(match[0]);
        }
    }
    stack[stack.length - 1].children.push(input.slice(pos));
    while (stack.length > 1) {
        const node = stack.pop();
        stack[stack.length - 1].children.push(node.literal, ...node.children);
    }

    const fragment = document.createDocumentFragment();
    function appendText(parent, text) {
        const syntax = /\[([^\[\]\n]+)\]\(([^)[\n]*)\)|\*\*([^*\n]+)\*\*|`([^`\n]+)`|\n/g;
        let last = 0, token;
        while ((token = syntax.exec(text))) {
            parent.append(document.createTextNode(text.slice(last, token.index)));
            if (token[1] !== undefined) {
                let url;
                try {
                    if (/\s/.test(token[2])) throw new Error("invalid URL");
                    url = new URL(token[2]);
                    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error("invalid URL");
                } catch { url = null; }
                if (url) {
                    const link = document.createElement("a");
                    link.href = url.href;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    link.textContent = token[1];
                    parent.append(link);
                } else parent.append(document.createTextNode(token[0]));
            } else if (token[3] !== undefined || token[4] !== undefined) {
                const node = document.createElement(token[3] !== undefined ? "strong" : "code");
                node.textContent = token[3] ?? token[4];
                parent.append(node);
            } else parent.append(document.createElement("br"));
            last = syntax.lastIndex;
        }
        parent.append(document.createTextNode(text.slice(last)));
    }
    function appendChildren(parent, children) {
        for (const child of children) {
            if (typeof child === "string") { appendText(parent, child); continue; }
            const node = document.createElement(child.tag === "b" ? "strong" : child.tag === "l" ? "em" : "div");
            if (child.tag === "=") node.style.textAlign = "center";
            if (child.tag === "poem") node.className = "poem";
            appendChildren(node, child.children);
            parent.append(node);
        }
    }
    appendChildren(fragment, stack[0].children);
    return fragment;
}
