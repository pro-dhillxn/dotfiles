import { getSupportedThinkingLevels, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { queue } from "../shared/queue.ts";
import { cappedThinking, childModels, isLocal, modelKey, requireModel, thinkingLevels, type ChildModel } from "./policy.ts";

interface Request {
	agent: string;
	task: string;
	sessionId?: string;
	model?: string;
	thinking?: ModelThinkingLevel;
}

async function approve(ctx: ExtensionContext, signal: AbortSignal | undefined, args: Request, initial: ChildModel) {
	const denied = new Error("Delegation was not approved.");
	if (!ctx.hasUI) throw denied;
	const models = childModels(ctx);
	const options = { signal, blockedKind: "permission" as const };
	let model = requireModel(models, modelKey(initial));
	while (true) {
		signal?.throwIfAborted();
		const parent = ctx.thinkingLevel ?? "off";
		const levels = getSupportedThinkingLevels(model);
		const inherit = cappedThinking(levels, parent);
		const recommended = cappedThinking(levels, parent, args.thinking);
		const choices = new Map<string, ModelThinkingLevel>();
		for (const level of new Set([recommended, inherit, ...levels])) {
			if (!level) continue;
			const label = level === inherit ? `Inherit (${level})` : level;
			const higher = thinkingLevels.indexOf(level) > thinkingLevels.indexOf(parent);
			const note = higher ? " · above parent" : level === recommended ? " · recommended" : "";
			choices.set(label + note, level);
		}
		const actions = [...choices.keys()];
		if (models.size > 1) actions.push("Change model");
		if (recommended) actions.push("Cancel");
		else actions.unshift("Cancel");
		const title = `${args.sessionId ? "Resume" : "Launch"} ${args.agent} · ${modelKey(model)}`;
		const choice = await ctx.ui.select(
			`${title}\n${args.task}\n\nApprove thinking (parent ${parent}, requested ${args.thinking ?? "inherit"}):`,
			actions, options,
		);
		if (choice === "Change model") {
			const key = await ctx.ui.select("Child model", [...models.keys(), "Cancel"], options);
			if (!key || key === "Cancel") throw denied;
			model = requireModel(models, key);
			continue;
		}
		const thinking = choice && choices.get(choice);
		if (!thinking) throw denied;
		return { model, thinking };
	}
}

export function scheduler(cloudLimit: () => number) {
	const local = queue();
	const cloud = queue();
	const confirm = queue();
	return async function schedule<T>(
		ctx: ExtensionContext, signal: AbortSignal | undefined, args: Request, previous: string,
		check: () => string, launch: (model: ChildModel, thinking: ModelThinkingLevel) => Promise<T>,
	) {
		const policy = check();
		if (!ctx.model) throw new Error("No active model.");
		const key = args.model ?? (args.sessionId ? previous : modelKey(ctx.model));
		const initial = requireModel(childModels(ctx), key);
		const approved = policy === "ask"
			? await confirm(1, signal, () => approve(ctx, signal, args, initial))
			: undefined;
		// Approval can change the model, so take a slot only after the last dialog.
		const selected = approved?.model ?? initial;
		const onDevice = isLocal(selected);
		const enqueue = onDevice ? local : cloud;
		return enqueue(onDevice ? 1 : cloudLimit(), signal, async () => {
			if (check() !== policy) throw new Error("Delegation mode changed. Retry the request.");
			const model = requireModel(childModels(ctx), modelKey(selected));
			if (isLocal(model) !== onDevice) throw new Error("Child backend changed. Retry the request.");
			const levels = getSupportedThinkingLevels(model);
			const thinking = approved?.thinking ?? cappedThinking(levels, ctx.thinkingLevel ?? "off", args.thinking);
			if (!thinking || !levels.includes(thinking)) {
				throw new Error(`No permitted thinking level. ${modelKey(model)} supports: ${levels.join(", ")}. Choose a different level or model.`);
			}
			return launch(model, thinking);
		});
	};
}
