import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { ProviderDriverKind } from "@t3tools/contracts";
import { useEnvironmentProviders } from "../../state/environments";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { GoogleIcon } from "../Icons";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useNavigate, useParams } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ActivityIcon, ChevronDownIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { petActivityAtom } from "../../state/pets";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger, PopoverTitle } from "../ui/popover";
import type { PetActivity, PetActivityKind } from "./petActivity";

export const SCALES = [75, 100, 125, 150] as const;
const PetScale = Schema.Literals(SCALES);
export function usePetScale() {
  return useLocalStorage("t3code:pet-scale:v1", 100, PetScale);
}

export function usePetActivity() {
  const route = resolveThreadRouteTarget(useParams({ strict: false }));
  return useAtomValue(
    petActivityAtom(route?.kind === "server" ? threadKey(route.threadRef) : null),
  );
}

const colors = {
  waiting: "bg-warning",
  failed: "bg-destructive",
  running: "bg-info",
  review: "bg-success",
} satisfies Record<PetActivityKind, string>;

function ThreadLogo({ item }: { item: PetActivity }) {
  const provider = useEnvironmentProviders()
    .get(item.environmentId)
    ?.find((entry) => entry.instanceId === item.instanceId);
  const model = item.model.toLowerCase().split("/").at(-1) ?? "";
  if (/^gemini/.test(model)) return <GoogleIcon className="size-3.5 shrink-0" />;
  const brand = /^claude/.test(model)
    ? "claudeAgent"
    : /^(gpt-|o[134](-|$)|codex)/.test(model)
      ? "codex"
      : /^grok/.test(model)
        ? "grok"
        : null;
  const driver = brand ? ProviderDriverKind.make(brand) : provider?.driver;
  if (!driver) return <ActivityIcon className="size-3.5 shrink-0 text-muted-foreground" />;
  return (
    <ProviderInstanceIcon
      driverKind={driver}
      displayName={provider?.displayName ?? driver}
      acpRegistryIconUrl={provider?.iconUrl}
      showBadge={false}
      iconClassName="size-3.5 shrink-0"
    />
  );
}

export function PetToolbar({
  activities,
  floating = false,
  onExpand,
}: {
  activities: readonly PetActivity[];
  floating?: boolean;
  onExpand?: ((expanded: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const navigate = useNavigate();
  const [scale, setScale] = usePetScale();
  const [open, setOpen] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const labels = {
    waiting: gt`Needs input`,
    failed: gt`Blocked`,
    running: gt`Running`,
    review: gt`Ready`,
  };
  const first = activities[0];
  const collapsed = floating && !first && !open && !customizing;
  return (
    <div className="pointer-events-auto relative flex h-10 items-center justify-center">
      {collapsed && (
        <span
          aria-hidden="true"
          className="absolute h-1 w-5 rounded-full bg-foreground/30 transition-opacity group-has-focus-visible/pet:opacity-0 group-hover/pet:opacity-0 motion-reduce:transition-none"
        />
      )}
      <div
        className={cn(
          "flex items-center gap-0.5 rounded-full border border-border/60 bg-popover/85 p-0.5 shadow-sm backdrop-blur-md",
          collapsed &&
            "scale-50 opacity-0 transition-[opacity,scale] delay-500 duration-200 group-has-focus-visible/pet:scale-100 group-has-focus-visible/pet:opacity-100 group-has-focus-visible/pet:delay-0 group-hover/pet:scale-100 group-hover/pet:opacity-100 group-hover/pet:delay-0 motion-reduce:transition-none",
        )}
      >
        <Popover
          open={open}
          onOpenChange={(value) => {
            setOpen(value);
            onExpand?.(value || customizing);
          }}
        >
          <PopoverTrigger
            openOnHover
            delay={100}
            closeDelay={220}
            aria-label={gt`Active threads`}

            render={<Button variant="ghost" size="xs-pill" />}
          >
            {first ? (
              <>
                <span className={cn("size-1.5 rounded-full", colors[first.kind])} />
                {activities.length}
              </>
            ) : (
              <ActivityIcon />
            )}
            <ChevronDownIcon className="size-3 text-muted-foreground" />
          </PopoverTrigger>
          <PopoverPopup
            width="md"
            padding="none"
            side={floating ? "top" : "bottom"}
            initialFocus={false}
            aria-label={gt`Active threads`}
          >
            <div className="sr-only">
              <PopoverTitle>{gt`Active threads`}</PopoverTitle>
            </div>
            <div className="max-h-[min(16rem,var(--available-height))] overflow-y-auto p-1">
              {!first && (
                <p className="px-2 py-2 text-xs text-muted-foreground">{gt`No active threads found.`}</p>
              )}
              {activities.map((item) => (
                <button
                  type="button"
                  key={threadKey(item)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => {
                    setOpen(false);
                    onExpand?.(false);
                    if (view !== window) void window.desktopBridge?.revealWindow();
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: { environmentId: item.environmentId, threadId: item.threadId },
                    });
                  }}
                >
                  <ThreadLogo item={item} />
                  <span className="min-w-0 flex-1 truncate" dir="auto">
                    {item.title}
                  </span>
                  <span className={cn("size-1.5 shrink-0 rounded-full", colors[item.kind])} />
                  <span
                    className={
                      item.kind === "running" ? "sr-only" : "shrink-0 text-xs text-muted-foreground"
                    }
                  >
                    {labels[item.kind]}
                  </span>
                </button>
              ))}
            </div>
          </PopoverPopup>
        </Popover>
        <span className="h-4 w-px bg-border" />
        <Popover
          open={customizing}
          onOpenChange={(value) => {
            setCustomizing(value);
            onExpand?.(value || open);
          }}
        >
          <PopoverTrigger
            aria-label={gt`Customize`}
            title={gt`Customize`}
            render={<Button variant="ghost" size="icon-xs-pill" />}
          >
            <SlidersHorizontalIcon />
          </PopoverTrigger>
          <PopoverPopup padding="compact" side={floating ? "top" : "bottom"}>
            <PopoverTitle>{gt`Size`}</PopoverTitle>
            <div className="mt-2 flex gap-1">
              {SCALES.map((value) => (
                <Button
                  key={value}
                  size="xs"
                  variant={scale === value ? "secondary" : "ghost"}
                  aria-pressed={scale === value}
                  onClick={() => setScale(value)}
                >
                  {value}%
                </Button>
              ))}
            </div>
          </PopoverPopup>
        </Popover>
      </div>
    </div>
  );
}
