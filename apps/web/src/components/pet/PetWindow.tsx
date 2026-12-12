import * as Schema from "effect/Schema";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { updateClientSettings } from "../../hooks/useSettings";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import {
  createPopoutContainer,
  makeNodesWithThisDocument,
  mirrorDocumentStyles,
  stylesLoaded,
} from "../../threadPopoutStore";
import { PortalContainerContext } from "../ui/portal-container";

let nextWindow = 0;
const KEY = "t3code:desktop-pet-position:v1";
const Position = Schema.NullOr(Schema.Struct({ x: Schema.Int, y: Schema.Int }));
type Point = NonNullable<typeof Position.Type>;

export function PetWindow({ children }: { children: ReactNode }) {
  const [portal, setPortal] = useState<{
    view: Window;
    root: HTMLElement;
    popups: HTMLElement;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the companion owns one native window for the lifetime of the selection
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!bridge?.layoutPetWindow) return;
    const name = `t3-pet:${++nextWindow}`;
    let disposed = false;
    let child: Window | null = null;
    let stop: (() => void) | undefined;
    async function open() {
      await bridge?.allowThreadPopout(name);
      if (disposed) return;
      child = window.open("about:blank", name, "popup");
      if (!child) return;
      const view = child;
      view.name = name;
      const doc = view.document;
      makeNodesWithThisDocument(doc);
      stop = mirrorDocumentStyles(doc);
      const style = doc.createElement("style");
      style.textContent =
        "html,body{background:transparent!important;overflow:hidden!important;margin:0!important}";
      doc.head.appendChild(style);
      view.addEventListener(
        "pagehide",
        () => {
          if (!disposed) void updateClientSettings({ petId: null });
        },
        { once: true },
      );
      await stylesLoaded(doc);
      if (!disposed && !view.closed)
        setPortal({ view, root: createPopoutContainer(doc), popups: createPopoutContainer(doc) });
    }
    void open().catch(() => child?.close());
    return () => {
      disposed = true;
      stop?.();
      child?.close();
    };
  }, []);
  if (!portal) return children;
  return createPortal(
    <OwnerWindowContext value={portal.view}>
      <PortalContainerContext value={portal.popups}>{children}</PortalContainerContext>
    </OwnerWindowContext>,
    portal.root,
  );
}

export function useDesktopPetLayout(view: Window) {
  const position = useRef<Point | null>(null);
  const expanded = useRef(false);
  const place = (element: HTMLElement | null) => {
    if (!element || view.closed || view === window) return;
    void window.desktopBridge
      ?.layoutPetWindow?.({
        name: view.name,
        position: position.current,
        width: element.offsetWidth,
        height: element.offsetHeight,
        expanded: expanded.current,
      })
      .then(({ left, top }) => {
        if (!element.isConnected) return;
        element.style.left = left + "px";
        element.style.top = top + "px";
      });
  };
  return {
    init(element: HTMLElement) {
      position.current ??= readLocalStorageValue(KEY, null, Position);
      place(element);
    },
    move(element: HTMLElement | null, point: Point | null) {
      position.current = point;
      place(element);
    },
    expand(element: HTMLElement | null, value: boolean) {
      if (expanded.current === value) return;
      expanded.current = value;
      place(element);
    },
    save() {
      writeLocalStorageValue(KEY, position.current, null, Position);
    },
  };
}
