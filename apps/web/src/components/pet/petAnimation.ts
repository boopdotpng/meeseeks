import type { CodexPetSpriteVersion } from "@t3tools/contracts";

// Timings and layouts match the Codex app, so pets drawn for it move the same way here.

export type PetState =
  | "idle"
  | "running-right"
  | "running-left"
  | "waving"
  | "jumping"
  | "failed"
  | "waiting"
  | "running"
  | "review";

export interface PetFrame {
  readonly rowIndex: number;
  readonly columnIndex: number;
  readonly frameDurationMs: number;
}

export interface PetFramePlan {
  readonly frames: ReadonlyArray<PetFrame>;
  /** Where playback continues after the last frame, or null to hold it. */
  readonly loopStartIndex: number | null;
}

export const PET_COLUMNS = 8;
export const PET_CELL_WIDTH = 192;
export const PET_CELL_HEIGHT = 208;

const ROWS_BY_VERSION: Record<CodexPetSpriteVersion, number> = { 1: 9, 2: 11, 3: 17 };

export function petSheetRows(version: CodexPetSpriteVersion): number {
  return ROWS_BY_VERSION[version];
}

/** v2 and v3 sheets have sixteen look directions in rows 9 and 10. */
export function petSheetCanLook(version: CodexPetSpriteVersion): boolean {
  return version !== 1;
}

function row(
  rowIndex: number,
  count: number,
  durationMs: number,
  lastDurationMs: number,
): PetFrame[] {
  return Array.from({ length: count }, (_, columnIndex) => ({
    rowIndex,
    columnIndex,
    frameDurationMs: columnIndex === count - 1 ? lastDurationMs : durationMs,
  }));
}

const IDLE: PetFrame[] = [280, 110, 110, 140, 140, 320].map((frameDurationMs, columnIndex) => ({
  rowIndex: 0,
  columnIndex,
  frameDurationMs,
}));
// After a state finishes, idle plays six times slower so a resting pet barely repaints.
const RESTING_IDLE = IDLE.map((frame) => ({
  ...frame,
  frameDurationMs: frame.frameDurationMs * 6,
}));

const FRAMES: Record<PetState, PetFrame[]> = {
  idle: IDLE,
  "running-right": row(1, 8, 120, 220),
  "running-left": row(2, 8, 120, 220),
  waving: row(3, 4, 140, 280),
  jumping: row(4, 5, 140, 280),
  failed: row(5, 8, 140, 240),
  waiting: row(6, 6, 150, 260),
  running: row(7, 6, 120, 220),
  review: row(8, 6, 150, 280),
};

// v3 sheets use four frames per state row and dedicated directional run rows.
const V3_RUN_ROW = { "running-right": 1, "running-left": 2 } as const;
const V3_FRAMES: Record<PetState, PetFrame[]> = {
  idle: [2010, 990, 1260, 2340].map((frameDurationMs, columnIndex) => ({
    rowIndex: 0,
    columnIndex,
    frameDurationMs,
  })),
  "running-right": row(V3_RUN_ROW["running-right"], 8, 120, 120),
  "running-left": row(V3_RUN_ROW["running-left"], 8, 120, 120),
  waving: FRAMES.waving,
  jumping: row(4, 4, 175, 315),
  failed: row(5, 4, 280, 380),
  waiting: row(6, 4, 225, 335),
  running: row(7, 4, 180, 280),
  review: row(8, 4, 225, 355),
};

/**
 * A state plays three times, then settles into a slow idle. Paused (reduced motion or a hidden
 * page) shows the state's first frame. `loop` repeats the state, as while dragging.
 */
export function petFramePlan(
  state: PetState,
  version: CodexPetSpriteVersion,
  options: { readonly paused: boolean; readonly loop: boolean },
): PetFramePlan {
  const isV3 = version === 3;
  const frames = (isV3 ? V3_FRAMES : FRAMES)[state];
  const resting = isV3 ? V3_FRAMES.idle : RESTING_IDLE;
  if (options.paused) return { frames: [frames[0]!], loopStartIndex: null };
  if (state === "idle") return { frames: resting, loopStartIndex: 0 };
  if (options.loop) return { frames, loopStartIndex: 0 };
  const played = [...frames, ...frames, ...frames];
  return { frames: [...played, ...resting], loopStartIndex: played.length };
}

/** The look direction cell facing `point` from the center of `rect`, in sixteen steps. */
export function petLookFrame(
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  point: { readonly x: number; readonly y: number },
): PetFrame | null {
  const dx = point.x - (rect.left + rect.width / 2);
  const dy = point.y - (rect.top + rect.height / 2);
  if (Math.hypot(dx, dy) <= 1) return null;
  const degrees = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  const index = Math.round(degrees / 22.5) % 16;
  return { rowIndex: 9 + Math.floor(index / 8), columnIndex: index % 8, frameDurationMs: 0 };
}

export function petBackgroundPosition(frame: PetFrame, rows: number): string {
  return `${(frame.columnIndex / (PET_COLUMNS - 1)) * 100}% ${(frame.rowIndex / (rows - 1)) * 100}%`;
}
