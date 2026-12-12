import type { CodexPetSpriteVersion } from "@t3tools/contracts";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import {
  PET_COLUMNS,
  petBackgroundPosition,
  petFramePlan,
  petSheetRows,
  type PetFrame,
  type PetState,
} from "./petAnimation";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeMotionPause(view: Window, listener: () => void): () => void {
  const query = view.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", listener);
  view.document.addEventListener("visibilitychange", listener);
  return () => {
    query.removeEventListener("change", listener);
    view.document.removeEventListener("visibilitychange", listener);
  };
}

// A hidden page or reduced motion holds a still frame, so nothing repaints unseen.
function readMotionPaused(view: Window): boolean {
  return view.document.hidden || view.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function PetSprite(props: {
  readonly sheetUrl: string;
  readonly version: CodexPetSpriteVersion;
  readonly state: PetState;
  /** Repeat the state instead of settling into idle after three plays. */
  readonly loop?: boolean;
  readonly still?: boolean;
  /** A still look direction, shown instead of the animation. */
  readonly lookFrame?: PetFrame | null;
  readonly className?: string;
}) {
  const { version, state, loop = false, lookFrame = null } = props;
  const ref = useRef<HTMLDivElement>(null);
  const view = useOwnerWindow();
  const paused =
    useSyncExternalStore(
      (listener) => subscribeMotionPause(view, listener),
      () => readMotionPaused(view),
      () => true,
    ) || props.still === true;
  const rows = petSheetRows(version);
  const lookRow = lookFrame?.rowIndex ?? -1;
  const lookColumn = lookFrame?.columnIndex ?? -1;

  // Frames are written to the element directly so playback never re-renders React.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- steps the sprite's DOM frame on a timer
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    if (!paused && lookRow >= 0) {
      element.style.backgroundPosition = petBackgroundPosition(
        { rowIndex: lookRow, columnIndex: lookColumn, frameDurationMs: 0 },
        rows,
      );
      return;
    }
    const { frames, loopStartIndex } = petFramePlan(state, version, { paused, loop });
    let timer: number | null = null;
    const show = (index: number) => {
      const frame = frames[index]!;
      element.style.backgroundPosition = petBackgroundPosition(frame, rows);
      const next = index + 1 < frames.length ? index + 1 : loopStartIndex;
      if (next !== null) timer = window.setTimeout(() => show(next), frame.frameDurationMs);
    };
    show(0);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [state, version, paused, loop, rows, lookRow, lookColumn]);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-pet-state={state}
      className={cn("aspect-[192/208] bg-no-repeat [image-rendering:pixelated]", props.className)}
      style={{
        backgroundImage: `url("${props.sheetUrl}")`,
        backgroundSize: `${PET_COLUMNS * 100}% ${rows * 100}%`,
      }}
    />
  );
}
