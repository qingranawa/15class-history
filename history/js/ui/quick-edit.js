// 首页已发布数据编辑，复用站点账户和现有 API。
import { manualCharacterIds, recordMatchesCharacter } from "../features/graph-data.js?v=20261202-relations";
import { onModalOpen, bindModalClose, safeCharacters } from "../core/common.js?v=20261120-frontend";

const editorRoles = new Set(["SupervisorGeneral", "DeputySupervisor", "Chairperson", "ExecutiveDeputyChair"]);
const grades = ["七上", "七下", "八上", "八下", "九上", "九下"];
const types = [["zhengshi", "正史"], ["waishi", "外史"], ["xishi", "戏史"]];

async function canEdit(item) {
    const auth = window.siteAuth;
    if (!auth?.isLiveData?.(item) || !Number.isSafeInteger(Number(item.id)) || Number(item.id) <= 0) return false;
    const user = await auth.autoLogin();
    return editorRoles.has(user?.role);
}

export async function bindQuickEdit(button, kind, item) {
    button.hidden = true;
    const open = () => openEditor(kind, item);
    button.onclick = open;
    if (await canEdit(item) && button.onclick === open) button.hidden = false;
}

function makeField(form, labelText, name, value, options = {}) {
    const label = document.createElement("label");
    label.textContent = labelText;
    const field = document.createElement(options.choices ? "select" : options.multiline ? "textarea" : "input");
    field.name = name;
    field.required = !!options.required;
    if (options.choices) {
        const choices = options.choices.slice();
        if (!choices.some(([key]) => key === String(value ?? ""))) choices.push([String(value ?? ""), String(value ?? "") || "未设置"]);
        choices.forEach(([key, title]) => {
            const option = document.createElement("option");
            option.value = key;
            option.textContent = title;
            field.appendChild(option);
        });
    } else if (!options.multiline) {
        field.type = options.type || "text";
    }
    field.value = value ?? "";
    label.appendChild(field);
    form.appendChild(label);
}

function makeRelationPicker(form, record) {
    const group = document.createElement("fieldset");
    group.className = "relation-picker";
    const legend = document.createElement("legend");
    legend.textContent = "相关人物";
    group.appendChild(legend);
    const existing = manualCharacterIds(record);
    makeField(group, "关联方式", "relationMode", existing === null ? "auto" : "manual", {
        choices: [["auto", "自动识别姓名和别号"], ["manual", "手动指定人物"]]
    });
    const mode = group.querySelector("select");
    const choices = document.createElement("div");
    choices.className = "relation-choices";
    const candidates = safeCharacters.filter(c => Number.isSafeInteger(Number(c.id)) && Number(c.id) > 0);
    const selected = new Set(existing ?? candidates.filter(c => recordMatchesCharacter(record, c)).map(c => Number(c.id)));
    for (const person of candidates) {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.name = "relatedCharacter";
        checkbox.value = String(person.id);
        checkbox.checked = selected.has(Number(person.id));
        label.append(checkbox, document.createTextNode(person.name));
        choices.appendChild(label);
    }
    if (!candidates.length) choices.textContent = "暂无可关联人物";
    const sync = () => { choices.hidden = mode.value !== "manual"; };
    mode.addEventListener("change", sync);
    sync();
    group.appendChild(choices);
    form.appendChild(group);
}

function getEditor() {
    let modal = document.getElementById("quickEditModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "quickEditModal";
    modal.className = "history-modal quick-edit-modal hidden";
    modal.innerHTML = `
        <div class="modal-overlay"></div>
        <div class="modal-container">
            <button type="button" class="modal-close-btn">✕</button>
            <h2 id="quickEditTitle"></h2>
            <form id="quickEditForm" class="quick-edit-form"></form>
        </div>
    `;
    document.body.appendChild(modal);
    bindModalClose(modal, modal.id);
    return modal;
}

async function openEditor(kind, item) {
    if (!await canEdit(item)) return;
    const modal = getEditor();
    const form = modal.querySelector("form");
    const record = kind === "record";
    modal.querySelector("h2").textContent = record ? "编辑史事" : "编辑人物";
    form.replaceChildren();
    if (record) {
        makeField(form, "标题", "title", item.title, { required: true });
        makeField(form, "学期", "grade", item.grade, { choices: grades.map(g => [g, g]), required: true });
        makeField(form, "类别", "type", item.type, { choices: types, required: true });
        makeField(form, "日期", "date", item.date, { type: "text" });
        makeField(form, "正文", "content", item.content, { multiline: true });
        makeField(form, "评语", "honorific", item.honorific, { multiline: true });
        makeField(form, "注释（英文逗号分隔各条）", "notes", item.notes, { multiline: true });
        makeRelationPicker(form, item);
    } else {
        makeField(form, "姓名", "name", item.name, { required: true });
        makeField(form, "别号（逗号分隔）", "nicknames", (item.nicknames || []).join("，"));
        makeField(form, "性别", "gender", item.gender, { choices: [["", "不详"], ["男", "男"], ["女", "女"]] });
        makeField(form, "初龄", "firstAge", item.firstAge ?? item.first_age);
        makeField(form, "特征", "traits", item.traits);
        makeField(form, "描述", "desc", item.desc ?? item.description, { multiline: true });
    }
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const save = document.createElement("button");
    save.type = "submit";
    save.className = "search-action-btn primary";
    save.textContent = "保存修改";
    form.append(status, save);
    form.onsubmit = async event => {
        event.preventDefault();
        if (save.disabled) return;
        const data = new FormData(form);
        const body = Object.fromEntries(data);
        if (record) {
            body.related_character_ids = body.relationMode === "manual" ? data.getAll("relatedCharacter").map(Number) : null;
            delete body.relationMode;
            delete body.relatedCharacter;
        }
        const requiredKey = record ? "title" : "name";
        if (!String(body[requiredKey]).trim()) {
            status.textContent = record ? "标题不能为空" : "姓名不能为空";
            return;
        }
        if (!record) body.nicknames = body.nicknames.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
        save.disabled = true;
        status.textContent = "正在保存…";
        try {
            if (!await canEdit(item)) throw new Error("当前账户没有编辑权限");
            await window.siteAuth.apiFetch(`/${record ? "records" : "characters"}/${Number(item.id)}`, {
                method: "PUT",
                body: JSON.stringify(body)
            });
            // 重新读取服务端数据，同时保留首页 URL 中的筛选及排序条件。
            window.location.reload();
        } catch (error) {
            status.textContent = error.message || "保存失败";
            save.disabled = false;
        }
    };
    // 编辑层始终位于原详情层之上。
    document.body.appendChild(modal);
    modal.classList.remove("hidden");
    onModalOpen(modal.id);
}
