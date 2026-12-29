import { digest } from "../shared/digest.ts";
import { documentLimit, validName } from "./documents.ts";

// Null is unmanaged. The snapshot tracks feedback, never authorization.
type Selection = { version: 1; project: string; name: string; snapshot: string | null };
export type Feature = Selection & (
	| { phase: "Draft" | "Unavailable" }
	| { phase: "Approved"; approval: string; pending: boolean }
);
export type Observation = string | null | undefined; // text, absent, unsafe

export function draft(project: string, name: string, snapshot: string | null): Feature {
	return { version: 1, project, name, snapshot, phase: "Draft" };
}

export function restoreFeature(data: unknown): Feature | null {
	if (data == null) return null;
	const saved = data as Partial<Feature>;
	const project = typeof saved.project === "string" ? saved.project : "";
	const name = typeof saved.name === "string" && validName(saved.name) ? saved.name : "";
	const snapshot = typeof saved.snapshot === "string" && Buffer.byteLength(saved.snapshot) <= documentLimit ? saved.snapshot : null;
	const base = draft(project, name, snapshot);
	// Legacy approval was a transient message, not permission to build.
	if (saved.version === 1 && saved.phase === "Approved" && typeof saved.approval === "string") {
		return { ...base, phase: "Approved", approval: saved.approval, pending: saved.pending === true };
	}
	return saved.phase === "Unavailable" ? { ...base, phase: "Unavailable" } : base;
}

export function transition(feature: Feature, event: "observe" | "plan" | "build" | "reviewed", text: Observation): Feature {
	const { project, name, snapshot } = feature;
	if (text === undefined) {
		return feature.phase === "Unavailable" ? feature : { ...draft(project, name, snapshot), phase: "Unavailable" };
	}
	if (event === "build" && text?.trim()) {
		return { ...feature, phase: "Approved", approval: digest(text), pending: true };
	}
	if (event === "plan" || feature.phase === "Unavailable" ||
		(feature.phase === "Approved" && (!text?.trim() || digest(text) !== feature.approval))) {
		feature = draft(project, name, snapshot);
	}
	if (event !== "reviewed") return feature;
	if (feature.phase === "Approved" && feature.pending) return { ...feature, snapshot: text, pending: false };
	return snapshot === text ? feature : { ...feature, snapshot: text };
}

export function roleFor(feature: Feature | null, stage: string | null) {
	return feature ? feature.phase === "Approved" ? "build" : "plan" : stage;
}
