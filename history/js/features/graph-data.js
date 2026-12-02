// null 使用姓名与别名自动识别；手动列表（含空列表）优先。
export function manualCharacterIds(record) {
    let value = record.related_character_ids;
    if (typeof value === "string") {
        try { value = JSON.parse(value); } catch { return null; }
    }
    return Array.isArray(value) ? [...new Set(value.filter(id => Number.isSafeInteger(id) && id > 0))] : null;
}

export function recordMatchesCharacter(record, character) {
    const ids = manualCharacterIds(record);
    if (ids !== null) return ids.includes(Number(character.id));
    const text = `${record.title || ""} ${record.content || ""}`.replace(/\[\/?[a-z=]+\]/g, "").toLowerCase();
    return [character.name, ...(character.nicknames || [])].some(name =>
        typeof name === "string" && name.trim() && text.includes(name.toLowerCase()));
}

export function formatNoteLines(notes) {
    return String(notes || "").split(",").map(line => line.trim()).join("\n");
}

// Index co-occurrences once per record, so pairs represent actual shared records.
export function indexGraph(records, characters) {
    const counts = characters.map(() => 0);
    const pairs = new Map();
    for (const record of records) {
        const matches = [];
        characters.forEach((character, index) => {
            if (recordMatchesCharacter(record, character)) { counts[index]++; matches.push(index); }
        });
        for (let i = 0; i < matches.length; i++) {
            for (let j = i + 1; j < matches.length; j++) {
                const key = `${matches[i]}:${matches[j]}`;
                pairs.set(key, (pairs.get(key) || 0) + 1);
            }
        }
    }
    return { counts, pairs: [...pairs].map(([key, count]) => {
        const [first, second] = key.split(":").map(Number);
        return { first, second, count };
    }) };
}
