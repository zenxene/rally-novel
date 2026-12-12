const CHAR_TRANSITIONS = {
    alive: ["alive", "dead", "missing", "unknown"],
    missing: ["missing", "alive", "dead", "unknown"],
    unknown: ["unknown", "alive", "dead", "missing"],
    dead: ["dead"], // Resurrecting the dead must go through an explicit correction; the state machine must not reach it directly
};
const FORESHADOW_TRANSITIONS = {
    open: ["open", "paid", "dropped"], paid: ["paid"], dropped: ["dropped", "open"],
};
export const canTransitionCharacter = (from, to) => CHAR_TRANSITIONS[from].includes(to);
export const canTransitionForeshadow = (from, to) => FORESHADOW_TRANSITIONS[from].includes(to);
function dup(ids, label, issues) {
    const seen = new Set();
    for (const id of ids) {
        if (seen.has(id))
            issues.push({ level: "error", code: "duplicate-id", message: `Duplicate ${label} id: ${id}`, refs: [id] });
        seen.add(id);
    }
}
/** Deterministic validation: referential integrity, duplicates, state-field conflicts. */
export function validateLedger(ledger, currentChapter = 0) {
    const issues = [];
    dup(ledger.characters.map(c => c.id), "character", issues);
    dup(ledger.foreshadows.map(f => f.id), "foreshadow", issues);
    dup(ledger.timeline.map(t => t.id), "timeline", issues);
    dup(ledger.places.map(p => p.id), "place", issues);
    dup(ledger.items.map(i => i.id), "item", issues);
    const charIds = new Set(ledger.characters.map(c => c.id));
    const placeIds = new Set(ledger.places.map(p => p.id));
    for (const c of ledger.characters) {
        for (const r of c.relations)
            if (!charIds.has(r.to))
                issues.push({ level: "error", code: "missing-ref", message: `Character ${c.id} has a relation pointing to nonexistent character ${r.to}`, refs: [c.id, r.to] });
        if (new Set(c.knowledge).size !== c.knowledge.length)
            issues.push({ level: "warning", code: "duplicate-knowledge", message: `Character ${c.id} knowledge set contains duplicates`, refs: [c.id] });
        const loc = c.state["locationId"];
        if (loc && !placeIds.has(loc))
            issues.push({ level: "error", code: "missing-ref", message: `Character ${c.id} is at a nonexistent place: ${loc}`, refs: [c.id, loc] });
    }
    for (const f of ledger.foreshadows) {
        if (f.status === "paid" && f.paidChapter === undefined)
            issues.push({ level: "error", code: "foreshadow-paid-no-chapter", message: `Foreshadow ${f.id} is paid off but has no payoff chapter`, refs: [f.id] });
        if (f.paidChapter !== undefined && f.paidChapter < f.plantedChapter)
            issues.push({ level: "error", code: "foreshadow-payoff-before-plant", message: `Foreshadow ${f.id} payoff is earlier than its planting`, refs: [f.id] });
        if (f.status === "open" && f.plannedPayoffChapter !== undefined && currentChapter > f.plannedPayoffChapter)
            issues.push({ level: "warning", code: "foreshadow-overdue", message: `Foreshadow ${f.id} is past its planned payoff chapter ${f.plannedPayoffChapter} (current ${currentChapter})`, refs: [f.id] });
    }
    for (const t of ledger.timeline)
        for (const p of t.participants)
            if (!charIds.has(p))
                issues.push({ level: "error", code: "missing-ref", message: `Timeline ${t.id} participant does not exist: ${p}`, refs: [t.id, p] });
    // Timeline inversion: sorted by reveal chapter, storyOrder should broadly increase; flashbacks must be marked in the description,
    // so only report "revealed later but story order falls back sharply with no flashback marker".
    const sorted = [...ledger.timeline].sort((a, b) => a.revealedChapter - b.revealedChapter);
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].storyOrder < sorted[i - 1].storyOrder && !/闪回|回忆|flashback/i.test(sorted[i].description))
            issues.push({ level: "warning", code: "timeline-inversion", message: `Timeline ${sorted[i].id} story order is inverted with no flashback marker`, refs: [sorted[i - 1].id, sorted[i].id] });
    }
    for (const item of ledger.items) {
        if (item.holderId && !charIds.has(item.holderId))
            issues.push({ level: "error", code: "missing-ref", message: `Item ${item.id} holder does not exist: ${item.holderId}`, refs: [item.id, item.holderId] });
        if (item.locationId && !placeIds.has(item.locationId))
            issues.push({ level: "error", code: "missing-ref", message: `Item ${item.id} is at a nonexistent place: ${item.locationId}`, refs: [item.id, item.locationId] });
        if (item.holderId && item.locationId)
            issues.push({ level: "warning", code: "item-two-places", message: `Item ${item.id} has both a holder and a location`, refs: [item.id] });
    }
    return issues;
}
export const findCharacter = (l, idOrName) => l.characters.find(c => c.id === idOrName || c.name === idOrName || c.aliases.includes(idOrName));
