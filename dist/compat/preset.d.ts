export interface PresetSlot {
    identifier: string;
    name: string;
    role: string;
    content: string;
    enabled: boolean;
    /** Position in prompt_order (0-based); slots not in the order sort last and are flagged. */
    order: number;
    inOrder: boolean;
    /** A marker slot is a placeholder (worldInfo/chatHistory, etc.); its content is filled in by the assembly engine. */
    marker: boolean;
    systemPrompt: boolean;
    injectionPosition?: number;
    injectionDepth?: number;
    injectionOrder?: number;
    /** Deep copy of the raw prompt; unknown fields are merged back losslessly from it. */
    raw: Record<string, any>;
}
export interface Preset {
    name?: string;
    slots: PresetSlot[];
    /** Sampling parameters passed through (temperature/top_p, etc.); annotated only, never rewritten. */
    sampling: Record<string, any>;
    /** Registered dynamic content (annotated only, never executed): identifier + kind. */
    dynamicContent: {
        identifier: string;
        kind: string;
    }[];
    raw: Record<string, any>;
}
/** Import an ST preset (object or JSON string). For prompt_order, character_id=100001 (global) is preferred, otherwise the first group. */
export declare function parsePreset(input: string | object): Preset;
export interface AssemblySlot {
    position: string;
    role: string;
    content: string;
    source: string;
    marker: boolean;
    injectionDepth?: number;
}
/** Map to assembly slot configuration: enabled slots only, sorted by order; markers keep their placeholder for the engine to fill. */
export declare function presetToAssemblySlots(preset: Preset): AssemblySlot[];
/** Export back to an ST preset: raw is the base, slot content/enabled/order changes are written back, unknown fields and sampling parameters stay as-is. */
export declare function exportPreset(preset: Preset): Record<string, any>;
