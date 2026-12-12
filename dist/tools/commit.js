import { canTransitionCharacter, canTransitionForeshadow, validateLedger } from "./ledger.js";
import { getChapter, saveProject } from "./project.js";
import { reviewChapter, reviewIssues } from "./review.js";
const clone = (v) => JSON.parse(JSON.stringify(v));
/** Review gate: deterministic consistency checks on the ledger (after the proposal is applied). */
export function reviewConsistency(ledger, currentChapter) {
    const issues = validateLedger(ledger, currentChapter);
    // Character state contradiction: a dead character appears as a timeline participant after the chapter of their death
    for (const c of ledger.characters) {
        const death = c.history.find(h => h.field === "status" && h.to === "dead");
        if (c.status === "dead" && death) {
            for (const t of ledger.timeline)
                if (t.revealedChapter > death.chapter && t.participants.includes(c.id) && !/闪回|回忆|尸|遗/.test(t.description))
                    issues.push({ level: "error", code: "dead-character-acts", message: `Dead character ${c.id} appears in chapter ${t.revealedChapter} event ${t.id}`, refs: [c.id, t.id] });
        }
    }
    return issues;
}
function applyChange(ledger, chapter, ch, issues) {
    const err = (code, message, refs) => { issues.push({ level: "error", code, message, refs }); };
    switch (ch.kind) {
        case "character.add": {
            if (ledger.characters.some(c => c.id === ch.character.id))
                return err("duplicate-id", `Character already exists: ${ch.character.id}`, [ch.character.id]);
            ledger.characters.push(clone(ch.character));
            return;
        }
        case "character.status":
        case "character.state":
        case "character.knowledge":
        case "character.relation": {
            const c = ledger.characters.find(x => x.id === ch.characterId);
            if (!c)
                return err("missing-ref", `Character does not exist: ${ch.characterId}`, [ch.characterId]);
            if (ch.kind === "character.status") {
                if (!canTransitionCharacter(c.status, ch.to))
                    return err("illegal-transition", `Character ${c.id} status transition ${c.status} -> ${ch.to} is not allowed`, [c.id]);
                c.history.push({ chapter, field: "status", from: c.status, to: ch.to, evidence: ch.evidence });
                c.status = ch.to;
            }
            else if (ch.kind === "character.state") {
                c.history.push({ chapter, field: ch.field, from: c.state[ch.field], to: ch.to, evidence: ch.evidence });
                c.state[ch.field] = ch.to;
            }
            else if (ch.kind === "character.knowledge") {
                if (!c.knowledge.includes(ch.fact))
                    c.knowledge.push(ch.fact);
            }
            else {
                const i = c.relations.findIndex(r => r.to === ch.relation.to && r.kind === ch.relation.kind);
                if (i >= 0)
                    c.relations[i] = ch.relation;
                else
                    c.relations.push(ch.relation);
            }
            return;
        }
        case "foreshadow.plant": {
            if (ledger.foreshadows.some(f => f.id === ch.foreshadow.id))
                return err("duplicate-id", `Foreshadow already exists: ${ch.foreshadow.id}`, [ch.foreshadow.id]);
            ledger.foreshadows.push(clone(ch.foreshadow));
            return;
        }
        case "foreshadow.payoff": {
            const f = ledger.foreshadows.find(x => x.id === ch.foreshadowId);
            if (!f)
                return err("missing-ref", `Foreshadow does not exist: ${ch.foreshadowId}`, [ch.foreshadowId]);
            if (f.status !== "open" || !canTransitionForeshadow(f.status, "paid"))
                return err("illegal-transition", `Foreshadow ${f.id} status transition ${f.status} -> paid is not allowed`, [f.id]);
            f.status = "paid";
            f.paidChapter = chapter;
            return;
        }
        case "timeline.add": {
            if (ledger.timeline.some(t => t.id === ch.event.id))
                return err("duplicate-id", `Timeline event already exists: ${ch.event.id}`, [ch.event.id]);
            ledger.timeline.push(clone(ch.event));
            return;
        }
        case "item.holder": {
            const item = ledger.items.find(x => x.id === ch.itemId);
            if (!item)
                return err("missing-ref", `Item does not exist: ${ch.itemId}`, [ch.itemId]);
            item.holderId = ch.holderId;
            item.locationId = ch.locationId;
            return;
        }
        case "place.state": {
            const place = ledger.places.find(x => x.id === ch.placeId);
            if (!place)
                return err("missing-ref", `Place does not exist: ${ch.placeId}`, [ch.placeId]);
            place.state[ch.field] = ch.to;
            return;
        }
    }
}
/** Validate a proposal: evidence must be a verbatim quote from this chapter's text; apply to a copy and run the gate, without touching canon. */
export function validateProposal(p, chapter, changes) {
    const issues = [];
    const text = getChapter(p, chapter)?.body ?? "";
    for (const ch of changes)
        if (!ch.evidence || !text.includes(ch.evidence))
            issues.push({ level: "error", code: "evidence-not-in-text", message: `Evidence not found verbatim in chapter ${chapter} text: ${ch.evidence?.slice(0, 40)}`, refs: [String(chapter)] });
    const draft = clone(p.ledger);
    for (const ch of changes)
        applyChange(draft, chapter, ch, issues);
    issues.push(...reviewConsistency(draft, chapter));
    // Merge in the review gate: text-level deterministic checks (knowledge leaks / forbidden reveals / proper names / duplicate paragraphs).
    // Knowledge newly added by this chapter's proposal counts as already known, avoiding false positives for "just learned it and said it aloud".
    const extraKnowledge = changes
        .filter((c) => c.kind === "character.knowledge")
        .map(c => ({ characterId: c.characterId, fact: c.fact }));
    issues.push(...reviewIssues(reviewChapter(p, chapter, { extraKnowledge })));
    return issues;
}
/** Post-write commit proposal: only registers the proposal; does not change canon or write the ledger to disk. */
export async function proposeCommit(p, chapter, extractor) {
    const text = getChapter(p, chapter)?.body;
    if (text === undefined)
        throw new Error(`Chapter does not exist: ${chapter}`);
    const changes = await extractor.extract({ chapter, text, ledger: clone(p.ledger) });
    const proposal = {
        id: `prop-${chapter}-${p.proposals.length + 1}`, chapter, changes,
        status: "pending", createdAt: new Date().toISOString(),
    };
    p.proposals.push(proposal);
    return { proposal, issues: validateProposal(p, chapter, changes) };
}
/** Only after human approval does it enter canon and get written to disk; approval is refused while the gate has errors (warnings may be waved through by a human). */
export function approveProposal(p, proposalId) {
    const proposal = p.proposals.find(x => x.id === proposalId);
    if (!proposal)
        throw new Error(`Proposal does not exist: ${proposalId}`);
    if (proposal.status !== "pending")
        throw new Error(`Proposal already decided: ${proposal.status}`);
    const issues = validateProposal(p, proposal.chapter, proposal.changes);
    if (issues.some(i => i.level === "error"))
        return issues; // does not enter canon
    const draft = clone(p.ledger);
    const applyIssues = [];
    for (const ch of proposal.changes)
        applyChange(draft, proposal.chapter, ch, applyIssues);
    if (applyIssues.some(i => i.level === "error"))
        return [...issues, ...applyIssues];
    p.ledger = draft;
    proposal.status = "approved";
    proposal.decidedAt = new Date().toISOString();
    saveProject(p);
    return issues;
}
export function rejectProposal(p, proposalId) {
    const proposal = p.proposals.find(x => x.id === proposalId);
    if (!proposal)
        throw new Error(`Proposal does not exist: ${proposalId}`);
    if (proposal.status !== "pending")
        throw new Error(`Proposal already decided: ${proposal.status}`);
    proposal.status = "rejected";
    proposal.decidedAt = new Date().toISOString();
    saveProject(p); // only the proposal status is written; the ledger is untouched
}
