// Index co-occurrences once per record, so pairs represent actual shared records.
export function indexGraph(records, characters) {
    const terms = characters.map(character => [character.name, ...(character.nicknames || [])]
        .filter(value => typeof value === "string" && value.trim())
        .map(value => value.toLowerCase()));
    const counts = characters.map(() => 0);
    const pairs = new Map();
    for (const record of records) {
        const text = `${record.title || ""} ${record.content || ""}`.toLowerCase();
        const matches = [];
        terms.forEach((names, index) => {
            if (names.some(name => text.includes(name))) { counts[index]++; matches.push(index); }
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
