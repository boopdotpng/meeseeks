import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { CodexPet, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { CheckIcon, PawPrintIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { petsList } from "../../state/pets";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { usePetSheetUrl } from "../pet/PetHost";
import { PetSprite } from "../pet/PetSprite";
import { PetToolbar, usePetActivity, usePetScale } from "../pet/PetToolbar";
import { Button } from "../ui/button";
import { SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function PetSettingsRow() {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  if (environmentId === null) return null;
  return <PetSettingsRowContent environmentId={environmentId} />;
}

function PetSettingsRowContent({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const petId = useClientSettings((settings) => settings.petId);
  const list = petsList({ environmentId, input: {} });
  const result = useAtomValue(list);
  const refresh = useAtomRefresh(list);
  const data = AsyncResult.getOrElse(result, () => null);
  const pets = data?.pets ?? [];
  const selected = pets.find((pet) => pet.id === petId);
  const [lastId, setLastId] = useState(petId);
  const preview = selected ?? pets.find((pet) => pet.id === lastId) ?? pets[0];
  const choose = (id: string | null) => {
    if (id !== null) setLastId(id);
    else if (selected) setLastId(selected.id);
    void updateClientSettings({ petId: id });
  };
  return (
    <SettingsSection
      {...searchableSetting("pet")}
      variant="plain"
      description={
        data && !pets.length
          ? gt`Add a pet made for Codex to ${data.directory} to use it here.`
          : gt`Reacts to what your agents are doing. Drag it anywhere.`
      }
      headerAction={
        preview ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => choose(selected ? null : preview.id)}
          >
            {selected ? gt`Hide pet` : gt`Show pet`}
          </Button>
        ) : null
      }
    >
      <div className="px-3 sm:px-4">
        {preview && <PetPreview key={preview.id} environmentId={environmentId} pet={preview} />}
        <div className="mb-3 flex items-center justify-between border-b pb-2">
          <h3 className="text-sm font-medium">{gt`My pets`}</h3>
          <Button
            aria-label={gt`Refresh`}
            title={gt`Refresh`}
            variant="ghost-muted"
            size="icon-sm"
            onClick={refresh}
          >
            <RefreshCwIcon />
          </Button>
        </div>
        {preview && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {[null, ...pets].map((pet) => (
              <PetCard
                key={pet?.id ?? ""}
                pet={pet}
                environmentId={environmentId}
                selected={(selected?.id ?? null) === (pet?.id ?? null)}
                onSelect={() => choose(pet?.id ?? null)}
              />
            ))}
          </div>
        )}
      </div>
    </SettingsSection>
  );
}

function PetPreview({ pet, environmentId }: { pet: CodexPet; environmentId: EnvironmentId }) {
  const [hover, setHover] = useState(false);
  const [scale] = usePetScale();
  const activities = usePetActivity();
  const url = usePetSheetUrl(environmentId, pet);
  return (
    <div className="flex flex-col items-center gap-1 py-6">
      <div className="flex h-52 items-end">
        <div
          style={{ width: (128 * scale) / 100 }}
          className="aspect-[192/208] motion-safe:transition-[width]"
          onPointerEnter={() => setHover(true)}
          onPointerLeave={() => setHover(false)}
        >
          {url && (
            <PetSprite
              sheetUrl={url}
              version={pet.spriteVersion}
              state={hover ? "jumping" : (activities[0]?.kind ?? "idle")}
              loop={hover}
              className="w-full drop-shadow-md"
            />
          )}
        </div>
      </div>
      <PetToolbar activities={activities} />
    </div>
  );
}

function PetCard({
  pet,
  environmentId,
  selected,
  onSelect,
}: {
  pet: CodexPet | null;
  environmentId: EnvironmentId;
  selected: boolean;
  onSelect: () => void;
}) {
  const gt = useGT();
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [hover, setHover] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only download and decode large sprite sheets for visible cards
  useEffect(() => {
    const element = ref.current;
    if (!element || !pet) return;
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry?.isIntersecting ?? false),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [pet]);
  const url = usePetSheetUrl(environmentId, visible ? pet : null);
  return (
    <button
      type="button"
      ref={ref}
      aria-pressed={selected}
      aria-label={pet?.displayName ?? gt`None`}
      onClick={onSelect}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      className={cn(
        "relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-2xl border p-4 text-center transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected
          ? "border-foreground/40 bg-muted/30 ring-1 ring-inset ring-foreground/30"
          : "border-border/70",
      )}
    >
      {selected && <CheckIcon className="absolute top-3 right-3 size-4" />}
      <span className="mb-2 flex h-20 items-center justify-center">
        {pet ? (
          url && (
            <PetSprite
              sheetUrl={url}
              version={pet.spriteVersion}
              state={hover ? "jumping" : "idle"}
              still={!hover}
              loop={hover}
              className="w-16"
            />
          )
        ) : (
          <PawPrintIcon className="size-8 text-muted-foreground" />
        )}
      </span>
      <span className="w-full truncate text-sm font-medium">{pet?.displayName ?? gt`None`}</span>
      <span className="line-clamp-3 min-h-12 text-xs leading-4 wrap-anywhere text-muted-foreground">
        {pet ? pet.description : gt`Hide pet`}
      </span>
    </button>
  );
}
