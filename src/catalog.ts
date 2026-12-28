import type { Model, SlashCommand } from "./conversation";

/**
 * What Claude Code last said it offers. It only tells once a process runs;
 * this fills the menus of a chat that has not started one yet.
 */
type Catalog = {
  models: Model[];
  /** Tokens at which each model's conversations are summarised. */
  compactAt: Record<string, number>;
  /** Commands by project folder, latest last. */
  commands: [folder: string, commands: SlashCommand[]][];
  /** Agents and tools, as the last chat had them. */
  helpers: SlashCommand[];
};

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** Offered until Claude Code has told which models there are (as of 2.1.358). */
const FIRST_MODELS: Model[] = [
  { value: "opus", id: "claude-opus-5-6", name: "Opus 5.6", efforts: EFFORTS },
  { value: "sonnet", id: "claude-sonnet-5-6", name: "Sonnet 5.6", efforts: EFFORTS },
  { value: "fable", id: "claude-fable-5-2", name: "Fable 5.2", efforts: EFFORTS },
  { value: "haiku", id: "claude-haiku-5-5", name: "Haiku 5.5", efforts: EFFORTS },
  { value: "claude-opus-5-5", id: "claude-opus-5-5", name: "Opus 5.5", efforts: EFFORTS },
  { value: "claude-sonnet-5-5", id: "claude-sonnet-5-5", name: "Sonnet 5.5", efforts: EFFORTS },
  { value: "claude-fable-5-1", id: "claude-fable-5-1", name: "Fable 5.1", efforts: EFFORTS },
];

const KEY = "shiftdeck.catalog";
const MAX_FOLDERS = 20;

const read = (): Catalog => ({
  models: [],
  compactAt: {},
  commands: [],
  helpers: [],
  ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Catalog>),
});
const write = (change: Partial<Catalog>) =>
  localStorage.setItem(KEY, JSON.stringify({ ...read(), ...change }));

export const knownModels = () => {
  const { models } = read();
  return models.length > 0 ? models : FIRST_MODELS;
};
export const knownCompactAt = (model: string | null) =>
  model === null ? null : (read().compactAt[model] ?? null);
/** In a folder that is new, what the other folders have in common with it. */
export const knownCommands = (folder: string) => {
  const { commands } = read();
  const own = commands.find(([path]) => path === folder)?.[1];
  return own ?? commands.at(-1)?.[1].filter(({ local }) => !local) ?? [];
};
export const knownHelpers = () => read().helpers;
export const rememberHelpers = (helpers: SlashCommand[]) => write({ helpers });

export const rememberModels = (models: Model[]) => write({ models });
export const rememberCompactAt = (model: string, tokens: number) =>
  write({ compactAt: { ...read().compactAt, [model]: tokens } });
export const rememberCommands = (folder: string, commands: SlashCommand[]) =>
  write({
    commands: [
      ...read().commands.filter(([path]) => path !== folder),
      [folder, commands] satisfies Catalog["commands"][number],
    ].slice(-MAX_FOLDERS),
  });

/** Model and effort picked on the start screen; every chat begins with them. */
export type Defaults = { model: string; effort: string };

const DEFAULTS_KEY = "shiftdeck.defaults";

export const readDefaults = (): Defaults => ({
  model: "opus",
  effort: "low",
  ...(JSON.parse(localStorage.getItem(DEFAULTS_KEY) ?? "{}") as Partial<Defaults>),
});
export const writeDefaults = (change: Partial<Defaults>) =>
  localStorage.setItem(DEFAULTS_KEY, JSON.stringify({ ...readDefaults(), ...change }));

/** What of the defaults Claude Code offers, as a model may have gone since. */
export function offered({ model, effort }: Defaults, models: Model[]) {
  const shown = models.find(({ value }) => value === model) ?? models[0];
  const efforts = shown?.efforts ?? [];
  return {
    model: shown ?? null,
    efforts,
    effort: efforts.includes(effort) ? effort : (efforts[0] ?? null),
  };
}

export function startSettings() {
  const { model, effort } = offered(readDefaults(), knownModels());
  return { model: model?.value ?? null, effort };
}
