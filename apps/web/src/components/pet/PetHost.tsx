import { useAtomValue } from "@effect/atom-react";
import type { CodexPet, ContextMenuItem, EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { observeResize } from "../../lib/observeResize";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { PetWindow, useDesktopPetLayout } from "./PetWindow";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { loadPetSheet, petsList } from "../../state/pets";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";

import { PetToolbar, SCALES, usePetScale, usePetActivity } from "./PetToolbar";
import type { PetActivity } from "./petActivity";
import { petLookFrame, petSheetCanLook, type PetFrame, type PetState } from "./petAnimation";
import { PetSprite } from "./PetSprite";

const POSITION_KEY = "t3code:pet-position:v1";
const PetPosition = Schema.Struct({ right: Schema.Number, bottom: Schema.Number });
type PetPosition = typeof PetPosition.Type;
const DEFAULT_POSITION: PetPosition = { right: 24, bottom: 96 };
const EDGE_MARGIN = 4;
const DRAG_THRESHOLD_PX = 4;
// Dragging that pauses this long stops the run cycle, so a held pet stands still.
const RUN_SETTLE_MS = 140;
// The pet follows the pointer this long after it last moved, then goes back to its animation.
const LOOK_HOLD_MS = 2_000;
// Three plays of the four-frame wave.
const WAVE_MS = 3 * (3 * 140 + 280);
// Codex shows a look direction only over these calm states.
const LOOKING_STATES: ReadonlySet<PetState> = new Set(["idle", "running"]);

/** Shows the Codex pet chosen in settings, read from this computer's Codex pets folder. */
export function PetHost() {
  const petId = useClientSettings((settings) => settings.petId);
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  if (petId === null || environmentId === null) return null;
  return <PetLoader environmentId={environmentId} petId={petId} />;
}

function PetLoader(props: { readonly environmentId: EnvironmentId; readonly petId: string }) {
  const result = useAtomValue(petsList({ environmentId: props.environmentId, input: {} }));
  const pet = AsyncResult.getOrElse(result, () => null)?.pets.find(
    (candidate) => candidate.id === props.petId,
  );
  const sheetUrl = usePetSheetUrl(props.environmentId, pet ?? null);
  if (pet === undefined || sheetUrl === null) return null;
  return (
    <PetWindow>
      <PetCompanion key={pet.id} pet={pet} sheetUrl={sheetUrl} />
    </PetWindow>
  );
}

export function usePetSheetUrl(environmentId: EnvironmentId, pet: CodexPet | null): string | null {
  const key = pet === null ? null : JSON.stringify([environmentId, pet.id, pet.revision]);
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- downloads the sheet from the server
  useEffect(() => {
    if (pet === null || key === null) return;
    let cancelled = false;
    let url: string | undefined;
    void loadPetSheet(environmentId, pet).then((image) => {
      if (cancelled || image === null) return;
      url = URL.createObjectURL(image);
      setLoaded({ key, url });
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [environmentId, key, pet]);
  return loaded !== null && loaded.key === key ? loaded.url : null;
}

function clampPosition(position: PetPosition, width: number, height: number): PetPosition {
  const maxRight = Math.max(EDGE_MARGIN, window.innerWidth - width - EDGE_MARGIN);
  const maxBottom = Math.max(EDGE_MARGIN, window.innerHeight - height - EDGE_MARGIN);
  return {
    right: Math.min(Math.max(position.right, EDGE_MARGIN), maxRight),
    bottom: Math.min(Math.max(position.bottom, EDGE_MARGIN), maxBottom),
  };
}

/** Moves the pet within the window and records where it ended up. */
function placePet(
  element: HTMLElement | null,
  positionRef: { current: PetPosition },
  position: PetPosition,
): void {
  if (element === null) return;
  const { offsetWidth: width, offsetHeight: height } = element;
  const next = clampPosition(position, width, height);
  positionRef.current = next;

  element.style.right = `${next.right}px`;
  element.style.bottom = `${next.bottom}px`;
}

function PetCompanion(props: { readonly pet: CodexPet; readonly sheetUrl: string }) {
  const { pet } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const activities = usePetActivity();
  const activity = activities[0] ?? null;
  const [scale, setScale] = usePetScale();
  const view = useOwnerWindow();
  const desktop = view !== window;
  const layout = useDesktopPetLayout(view);
  const spriteRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [initialPosition] = useState(() =>
    readLocalStorageValue(POSITION_KEY, DEFAULT_POSITION, PetPosition),
  );
  const positionRef = useRef<PetPosition>(initialPosition);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    origin: PetPosition;
    screenOrigin: { x: number; y: number };
    moved: boolean;
  } | null>(null);
  const runSettleTimer = useRef<number | null>(null);

  const [hovered, setHovered] = useState(false);
  const [heading, setHeading] = useState<"running-left" | "running-right" | null>(null);
  const [dragging, setDragging] = useState(false);
  // Codex greets with a wave when the pet wakes up; a click without news waves again.
  const [waving, setWaving] = useState(true);
  const waveTimer = useRef<number | null>(null);
  const [lookFrame, setLookFrame] = useState<PetFrame | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer ends the greeting wave
  useEffect(() => {
    waveTimer.current = window.setTimeout(() => setWaving(false), WAVE_MS);
    return () => {
      if (waveTimer.current !== null) window.clearTimeout(waveTimer.current);
      if (runSettleTimer.current !== null) window.clearTimeout(runSettleTimer.current);
    };
  }, []);

  const wave = () => {
    if (waveTimer.current !== null) window.clearTimeout(waveTimer.current);
    setWaving(true);
    waveTimer.current = window.setTimeout(() => setWaving(false), WAVE_MS);
  };

  const applyPosition = (position: PetPosition) => placePet(rootRef.current, positionRef, position);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the pet inside a resized window
  useEffect(() => {
    const element = rootRef.current;
    if (desktop && element) {
      layout.init(element);
      return observeResize(element, () => layout.init(element));
    }
    placePet(element, positionRef, positionRef.current);
    const onResize = () => placePet(element, positionRef, positionRef.current);
    const stopObserving = element && observeResize(element, onResize);
    window.addEventListener("resize", onResize);
    return () => {
      stopObserving?.();
      window.removeEventListener("resize", onResize);
    };
  }, [desktop, layout]);

  const canLook = petSheetCanLook(pet.spriteVersion);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the window's pointer
  useEffect(() => {
    if (!canLook || dragging || waving || hovered) return;
    let frame: number | null = null;
    let release: number | null = null;
    let point: { x: number; y: number } | null = null;
    const update = () => {
      frame = null;
      const element = spriteRef.current;
      if (element === null || point === null) return;
      const next = petLookFrame(element.getBoundingClientRect(), point);
      setLookFrame((current) =>
        current?.rowIndex === next?.rowIndex && current?.columnIndex === next?.columnIndex
          ? current
          : next,
      );
    };
    const onPointerMove = (event: PointerEvent) => {
      point = desktop
        ? { x: event.screenX - view.screenX, y: event.screenY - view.screenY }
        : { x: event.clientX, y: event.clientY };
      frame ??= window.requestAnimationFrame(update);
      if (release !== null) window.clearTimeout(release);
      release = window.setTimeout(() => setLookFrame(null), LOOK_HOLD_MS);
    };
    view.addEventListener("pointermove", onPointerMove, { passive: true });
    if (desktop) window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => {
      view.removeEventListener("pointermove", onPointerMove);
      if (desktop) window.removeEventListener("pointermove", onPointerMove);
      if (frame !== null) window.cancelAnimationFrame(frame);
      setLookFrame(null);
      if (release !== null) window.clearTimeout(release);
    };
  }, [canLook, dragging, waving, hovered, view, desktop]);

  const state: PetState =
    heading ??
    (dragging ? "idle" : waving ? "waving" : hovered ? "jumping" : (activity?.kind ?? "idle"));
  const shownLook = !dragging && !hovered && LOOKING_STATES.has(state) ? lookFrame : null;

  const openActivity = (target: PetActivity) => {
    if (desktop) void window.desktopBridge?.revealWindow();
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: target.environmentId, threadId: target.threadId },
    });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: desktop ? event.screenX : event.clientX,
      startY: desktop ? event.screenY : event.clientY,
      lastX: desktop ? event.screenX : event.clientX,
      origin: positionRef.current,
      screenOrigin: {
        x: view.screenX + (rootRef.current?.offsetLeft ?? 0),
        y: view.screenY + (rootRef.current?.offsetTop ?? 0),
      },
      moved: false,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const dx = (desktop ? event.screenX : event.clientX) - drag.startX;
    const dy = (desktop ? event.screenY : event.clientY) - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    if (!drag.moved) {
      setWaving(false);
      drag.moved = true;
      setDragging(true);
    }
    if (desktop)
      layout.move(rootRef.current, {
        x: Math.round(drag.screenOrigin.x + dx),
        y: Math.round(drag.screenOrigin.y + dy),
      });
    else applyPosition({ right: drag.origin.right - dx, bottom: drag.origin.bottom - dy });
    const step = (desktop ? event.screenX : event.clientX) - drag.lastX;
    drag.lastX = desktop ? event.screenX : event.clientX;
    if (Math.abs(step) < 1) return;
    setHeading(step > 0 ? "running-right" : "running-left");
    if (runSettleTimer.current !== null) window.clearTimeout(runSettleTimer.current);
    runSettleTimer.current = window.setTimeout(() => setHeading(null), RUN_SETTLE_MS);
  };

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (runSettleTimer.current !== null) window.clearTimeout(runSettleTimer.current);
    setHeading(null);
    setDragging(false);
    if (drag.moved) {
      if (desktop) layout.save();
      else writeLocalStorageValue(POSITION_KEY, positionRef.current, DEFAULT_POSITION, PetPosition);
      return;
    }
    if (cancelled) return;
    if (activity !== null) openActivity(activity);
    else wave();
  };

  const onContextMenu = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const api = readLocalApi();
    if (!api) return;
    const items: ContextMenuItem[] = [
      {
        id: "scale",
        label: `${pet.displayName} · ${scale}%`,
        children: SCALES.map((value) => ({
          id: String(value),
          label: `${value}%`,
          checked: scale === value,
        })),
      },
      { id: "choose", label: gt`Choose pet…` },
      { id: "reset", label: gt`Move back to corner` },
      { id: "hide", label: gt`Hide pet` },
    ];
    const action = await api.contextMenu.show(
      items,
      desktop ? undefined : { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    const nextScale = SCALES.find((value) => String(value) === action);
    if (nextScale !== undefined) setScale(nextScale);
    else if (action === "hide") void updateClientSettings({ petId: null });
    else if (action === "choose") {
      if (desktop) void window.desktopBridge?.revealWindow();
      void navigate({ to: "/settings/appearance", hash: "pet" });
    } else if (action === "reset") {
      if (desktop) {
        layout.move(rootRef.current, null);
        layout.save();
        return;
      }
      applyPosition(DEFAULT_POSITION);
      writeLocalStorageValue(POSITION_KEY, DEFAULT_POSITION, DEFAULT_POSITION, PetPosition);
    }
  };

  return (
    <div
      ref={rootRef}
      className="pointer-events-none group/pet fixed z-30 flex flex-col items-center"
      style={{
        right: desktop ? undefined : initialPosition.right,
        bottom: desktop ? undefined : initialPosition.bottom,
        width: (112 * scale) / 100,
      }}
    >
      <button
        ref={spriteRef}
        type="button"
        onClick={(event) => {
          if (event.detail === 0) {
            if (activity !== null) openActivity(activity);
            else wave();
          }
        }}
        aria-label={activity ? `${pet.displayName}: ${activity.title}` : pet.displayName}
        className={cn(
          "pointer-events-auto relative block w-full touch-none rounded-2xl select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        onPointerEnter={() => {
          setHovered(true);
          setWaving(false);
        }}
        onPointerLeave={() => setHovered(false)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endDrag(event, false)}
        onPointerCancel={(event) => endDrag(event, true)}
        onContextMenu={(event) => void onContextMenu(event)}
      >
        <span
          aria-hidden="true"
          className="absolute inset-x-[21%] bottom-[3%] h-[7%] rounded-full bg-black/25 blur-xs"
        />
        {state === "waving" ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 112 121"
            className="pointer-events-none absolute inset-0 z-10 w-full text-warning drop-shadow-sm motion-safe:transition-transform motion-safe:duration-300 motion-safe:starting:scale-75"
          >
            <path
              fill="currentColor"
              d="M100 5l2 8 6 2-6 2-2 8-2-8-6-2 6-2zM106 25l1 4 3 1-3 1-1 4-1-4-3-1 3-1zM8 69l1.5 6 4.5 1.5-4.5 1.5L8 84l-1.5-6L2 76.5 6.5 75z"
            />
          </svg>
        ) : null}
        <PetSprite
          sheetUrl={props.sheetUrl}
          version={pet.spriteVersion}
          state={state}
          loop={heading !== null || state === "jumping"}
          lookFrame={shownLook}
          className="relative w-full drop-shadow-md"
        />
      </button>
      <PetToolbar
        activities={activities}
        floating
        onExpand={desktop ? (value) => layout.expand(rootRef.current, value) : undefined}
      />
    </div>
  );
}
