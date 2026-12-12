// World book import/export: the entries array (character_book form) and the entries object dictionary (ST export) are normalized uniformly;
// export restores the ST-form entries array, merges raw unknown fields back, and round-trips losslessly. Zero runtime dependencies.
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function deepClone(value) {
    if (Array.isArray(value))
        return value.map((item) => deepClone(item));
    if (isPlainObject(value)) {
        const out = {};
        for (const [k, v] of Object.entries(value))
            out[k] = deepClone(v);
        return out;
    }
    return value;
}
function fail(reason) {
    return new Error(`normalizeWorldBook: ${reason}`);
}
/** Take the first non-undefined value in alias order. */
function pick(source, aliases) {
    for (const alias of aliases) {
        if (source[alias] !== undefined)
            return source[alias];
    }
    return undefined;
}
function toStringArray(value) {
    if (Array.isArray(value))
        return value.filter((v) => typeof v === "string");
    if (typeof value === "string" && value !== "")
        return [value];
    return [];
}
function toBoolean(value, fallback) {
    if (typeof value === "boolean")
        return value;
    if (typeof value === "number")
        return value !== 0;
    if (typeof value === "string") {
        if (value.toLowerCase() === "true")
            return true;
        if (value.toLowerCase() === "false")
            return false;
    }
    return fallback;
}
function toNumberOrUndefined(value) {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
        return Number(value);
    return undefined;
}
function normalizeEntry(rawEntry, index) {
    if (!isPlainObject(rawEntry))
        throw fail(`entries[${index}] is not an object`);
    const raw = deepClone(rawEntry);
    const idValue = pick(raw, ["id", "uid"]);
    const nameValue = pick(raw, ["name", "comment"]);
    const disableValue = pick(raw, ["disable", "disabled"]);
    const enabledValue = raw.enabled;
    // The ST character_book form puts selectiveLogic/case_sensitive/scan_depth in the entry's extensions
    // (verified against the official default card); when missing at the top level, fall back to reading extensions, or the secondary-key logic would be silently ignored.
    const ext = isPlainObject(raw.extensions) ? raw.extensions : {};
    const scanDepth = toNumberOrUndefined(pick(raw, ["scanDepth", "scan_depth"]) ?? pick(ext, ["scanDepth", "scan_depth"]));
    const priority = toNumberOrUndefined(raw.priority);
    const insertionOrder = toNumberOrUndefined(pick(raw, ["insertion_order", "order", "insertionOrder"]));
    const selectiveLogic = pick(raw, ["selectiveLogic", "selective_logic"]) ?? pick(ext, ["selectiveLogic", "selective_logic"]);
    const position = pick(raw, ["position"]);
    const entry = {
        id: idValue !== undefined && idValue !== null ? String(idValue) : String(index),
        keys: toStringArray(pick(raw, ["keys", "key"])),
        secondaryKeys: toStringArray(pick(raw, ["secondary_keys", "secondaryKeys", "keysecondary", "keySecondary"])),
        selective: toBoolean(raw.selective, false),
        selectiveLogic: typeof selectiveLogic === "number" || typeof selectiveLogic === "string" ? selectiveLogic : 0,
        content: typeof raw.content === "string" ? raw.content : "",
        constant: toBoolean(raw.constant, false),
        enabled: enabledValue !== undefined ? toBoolean(enabledValue, true) : disableValue !== undefined ? !toBoolean(disableValue, false) : true,
        insertionOrder: insertionOrder ?? 100,
        position: typeof position === "string" || typeof position === "number" ? position : 0,
        caseSensitive: toBoolean(pick(raw, ["caseSensitive", "case_sensitive"]) ?? pick(ext, ["caseSensitive", "case_sensitive"]), false),
        extensions: isPlainObject(raw.extensions) ? deepClone(raw.extensions) : {},
        raw,
    };
    if (typeof nameValue === "string")
        entry.name = nameValue; // keep even the empty string, for lossless export round-trip
    if (scanDepth !== undefined)
        entry.scanDepth = scanDepth;
    if (priority !== undefined)
        entry.priority = priority;
    return entry;
}
/**
 * Normalize a world book. Supports:
 * - character_book form: { name, scan_depth, token_budget, recursive_scanning, extensions, entries: [...] }
 * - ST export form: { entries: { "0": {...}, "1": {...} } } (dictionary sorted by numeric key)
 * - a { character_book: {...} } wrapper, ST entries in an entries array, or the entry array itself
 * Field aliases key/keys, keysecondary/secondary_keys, disable/enabled, order/insertion_order,
 * selectiveLogic/selective_logic, caseSensitive/case_sensitive, and scanDepth/scan_depth are unified;
 * unknown fields are kept in raw.
 */
export function normalizeWorldBook(input) {
    let source = input;
    if (isPlainObject(source) && source.entries === undefined && isPlainObject(source.character_book)) {
        source = source.character_book;
    }
    if (Array.isArray(source))
        source = { entries: source };
    if (!isPlainObject(source))
        throw fail("world book is not an object");
    const rawEntries = source.entries;
    let entryList;
    if (Array.isArray(rawEntries)) {
        entryList = rawEntries;
    }
    else if (isPlainObject(rawEntries)) {
        const keys = Object.keys(rawEntries).sort((a, b) => {
            const na = Number(a);
            const nb = Number(b);
            if (Number.isFinite(na) && Number.isFinite(nb))
                return na - nb;
            return a < b ? -1 : a > b ? 1 : 0;
        });
        entryList = keys.map((k) => rawEntries[k]);
    }
    else {
        throw fail("entries is missing or is neither an array nor an object dictionary");
    }
    const book = {
        entries: entryList.map((entry, i) => normalizeEntry(entry, i)),
        extensions: isPlainObject(source.extensions) ? deepClone(source.extensions) : {},
        raw: deepClone(source),
    };
    if (typeof source.name === "string")
        book.name = source.name;
    const scanDepth = toNumberOrUndefined(pick(source, ["scanDepth", "scan_depth"]));
    if (scanDepth !== undefined)
        book.scanDepth = scanDepth;
    const tokenBudget = toNumberOrUndefined(pick(source, ["tokenBudget", "token_budget"]));
    if (tokenBudget !== undefined)
        book.tokenBudget = tokenBudget;
    const recursive = pick(source, ["recursiveScanning", "recursive_scanning"]);
    if (recursive !== undefined)
        book.recursiveScanning = toBoolean(recursive, false);
    return book;
}
/**
 * Write a normalized value back into the target object: every alias key already present in raw is updated in sync (keeping the original form for a lossless round-trip);
 * when no alias exists, the canonical key is written. When value is undefined no new key is written (existing keys are deleted to reflect the clearing).
 */
function writeBack(target, aliases, canonical, value, defaultValue) {
    const present = aliases.filter((alias) => alias in target);
    if (present.length === 0) {
        // When the original entry lacks this field and the normalized value is just the default, do not inject a new key:
        // real cards (ST character_book / community world books) commonly omit selectiveLogic/caseSensitive etc.,
        // and injecting defaults would make the export differ from the original file, breaking the lossless round-trip.
        if (value !== undefined && value !== defaultValue)
            target[canonical] = deepClone(value);
        return;
    }
    // When raw is null and the normalized value is just the default (e.g. ST's scanDepth/caseSensitive: null), keep null for a lossless round-trip;
    // only delete when raw held a concrete value and the normalized value was cleared (undefined).
    if (value === undefined || value === defaultValue) {
        if (present.every((alias) => target[alias] === null || target[alias] === undefined))
            return;
        if (value === undefined) {
            for (const alias of present)
                delete target[alias];
            return;
        }
    }
    for (const alias of present)
        target[alias] = deepClone(value);
}
/**
 * Like writeBack, but when the field is absent at the top level and present in extensions (the ST character_book form),
 * write back to the original key in extensions instead of injecting a duplicate field at the top level.
 */
function writeBackExtAware(target, aliases, canonical, value, defaultValue) {
    const topPresent = aliases.some((alias) => alias in target);
    const ext = isPlainObject(target.extensions) ? target.extensions : null;
    if (!topPresent && ext && aliases.some((alias) => alias in ext)) {
        for (const alias of aliases) {
            if (alias in ext && ext[alias] !== null && value !== undefined)
                ext[alias] = deepClone(value);
        }
        return;
    }
    writeBack(target, aliases, canonical, value, defaultValue);
}
function exportEntry(entry) {
    const out = isPlainObject(entry.raw) ? deepClone(entry.raw) : {};
    // Sync extensions first, so the writeBackExtAware calls below can write normalized fields back to the original extensions keys
    if (isPlainObject(entry.extensions) && (Object.keys(entry.extensions).length > 0 || ("extensions" in out && out.extensions !== null))) {
        out.extensions = deepClone(entry.extensions);
    }
    // id: if raw has uid write uid (restoring a numeric id as a number), if it has id write id; with neither, a numeric id writes uid, otherwise id
    if ("uid" in out || "id" in out) {
        if ("uid" in out)
            out.uid = /^-?\d+$/.test(entry.id) ? Number(entry.id) : entry.id;
        if ("id" in out)
            out.id = /^-?\d+$/.test(entry.id) && typeof out.id === "number" ? Number(entry.id) : entry.id;
    }
    else if (/^-?\d+$/.test(entry.id)) {
        out.uid = Number(entry.id);
    }
    else {
        out.id = entry.id;
    }
    writeBack(out, ["name", "comment"], "comment", entry.name);
    writeBack(out, ["keys", "key"], "key", entry.keys);
    writeBack(out, ["secondary_keys", "secondaryKeys", "keysecondary", "keySecondary"], "keysecondary", entry.secondaryKeys);
    writeBack(out, ["selective"], "selective", entry.selective, false);
    writeBackExtAware(out, ["selectiveLogic", "selective_logic"], "selectiveLogic", entry.selectiveLogic, 0);
    writeBack(out, ["content"], "content", entry.content, "");
    writeBack(out, ["constant"], "constant", entry.constant, false);
    // enabled and disable are antonyms: sync whichever raw has (keeping null when it means the default enabled); with neither, write ST's disable
    if ("enabled" in out && !(out.enabled === null && entry.enabled))
        out.enabled = entry.enabled;
    if ("disable" in out && !(out.disable === null && entry.enabled))
        out.disable = !entry.enabled;
    if ("disabled" in out && !(out.disabled === null && entry.enabled))
        out.disabled = !entry.enabled;
    if (!("enabled" in out) && !("disable" in out) && !("disabled" in out) && !entry.enabled)
        out.disable = true;
    writeBack(out, ["insertion_order", "order", "insertionOrder"], "order", entry.insertionOrder, 100);
    writeBack(out, ["position"], "position", entry.position, 0);
    writeBackExtAware(out, ["caseSensitive", "case_sensitive"], "caseSensitive", entry.caseSensitive, false);
    writeBackExtAware(out, ["scanDepth", "scan_depth"], "scanDepth", entry.scanDepth);
    writeBack(out, ["priority"], "priority", entry.priority);
    return out;
}
/**
 * Export an ST-form world book: entries as an array, raw unknown fields merged back,
 * normalized fields written back in raw's original alias form, so import -> export round-trips losslessly.
 */
export function exportWorldBook(book) {
    if (!isPlainObject(book) || !Array.isArray(book.entries)) {
        throw new Error("exportWorldBook: book.entries is missing or is not an array");
    }
    const out = isPlainObject(book.raw) ? deepClone(book.raw) : {};
    delete out.character_book;
    writeBack(out, ["name"], "name", book.name);
    writeBack(out, ["scanDepth", "scan_depth"], "scanDepth", book.scanDepth);
    writeBack(out, ["tokenBudget", "token_budget"], "tokenBudget", book.tokenBudget);
    writeBack(out, ["recursiveScanning", "recursive_scanning"], "recursiveScanning", book.recursiveScanning);
    if (isPlainObject(book.extensions) && (Object.keys(book.extensions).length > 0 || ("extensions" in out && out.extensions !== null))) {
        out.extensions = deepClone(book.extensions);
    }
    const exported = book.entries.map((entry) => exportEntry(entry));
    // Keep the original form: an ST export is an entries object dictionary, character_book is an array;
    // although tavern can import either form, a lossless round-trip requires restoring it as-is.
    if (isPlainObject(book.raw?.entries)) {
        const dict = {};
        book.entries.forEach((entry, i) => {
            dict[entry.id] = exported[i];
        });
        out.entries = dict;
    }
    else {
        out.entries = exported;
    }
    return out;
}
