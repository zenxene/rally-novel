/** Minimal prototype: project the project into a model the work surface can render (chapter tree / ledger counts / proposals awaiting review). Pure function, no UI. */
export function buildSurfaceModel(p) {
    return {
        title: p.meta.title,
        chapters: p.chapters.map(c => ({ number: c.number, title: c.title, status: c.status })),
        outline: p.outline,
        ledgerCounts: {
            characters: p.ledger.characters.length,
            openForeshadows: p.ledger.foreshadows.filter(f => f.status === "open").length,
            timeline: p.ledger.timeline.length,
        },
        pendingProposals: p.proposals.filter(x => x.status === "pending").map(x => x.id),
    };
}
