import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { parseThreadKey } from "@t3tools/client-runtime/state/entities";
import {
  createEnvironmentRpcQueryAtomFamily,
  executeAtomQuery,
} from "@t3tools/client-runtime/state/runtime";
import { type CodexPet, type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import {
  resolvePetActivity,
  samePetActivity,
  type PetActivity,
} from "../components/pet/petActivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { assetEnvironment } from "./assets";
import { environmentSession } from "./session";
import { environmentThreadShells } from "./threads";

export const petsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:pets:list",
  tag: WS_METHODS.petsList,
  staleTimeMs: 10_000,
  idleTtlMs: 5 * 60_000,
});

// Reads the live list so visits and status changes land at once; the stable result keeps a
// running thread's streaming ticks from re-rendering the pet. Keyed by the open thread's key.
export const petActivityAtom = Atom.family((openThreadKey: string | null) => {
  const openThread = openThreadKey === null ? null : parseThreadKey(openThreadKey);
  let previous: readonly PetActivity[] = [];
  return Atom.make((get) => {
    const next = resolvePetActivity(
      get(environmentThreadShells.liveNavigationThreadShellsAtom),
      openThread,
    );
    if (samePetActivity(previous, next)) return previous;
    previous = next;
    return next;
  }).pipe(Atom.withLabel("web-pet-activity"));
});

const MAX_CACHED_SHEETS = 16;
const sheetCache = new Map<string, Promise<Blob | null>>();

function sheetKey(environmentId: EnvironmentId, pet: CodexPet): string {
  return JSON.stringify([environmentId, pet.id, pet.revision]);
}

async function downloadSheet(environmentId: EnvironmentId, petId: string): Promise<Blob | null> {
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "codex-pet-spritesheet", petId } },
    }),
    { label: "pet sprite sheet", reportFailure: false, refresh: true },
  );
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (minted._tag !== "Success" || connection._tag === "None") return null;
  const url = resolveAssetUrl(connection.value.httpBaseUrl, minted.value.relativeUrl);
  if (url === null) return null;
  const response = await fetch(url);
  if (!response.ok) return null;
  const image = await response.blob();
  return image.type.startsWith("image/") ? image : null;
}

/**
 * A blob for the pet's sprite sheet, downloaded once per revision so the signed URL may
 * expire. Failures are dropped from the cache so the next request retries.
 */
export function loadPetSheet(environmentId: EnvironmentId, pet: CodexPet): Promise<Blob | null> {
  const key = sheetKey(environmentId, pet);
  const cached = sheetCache.get(key);
  if (cached) {
    sheetCache.delete(key);
    sheetCache.set(key, cached);
    return cached;
  }
  const loading = downloadSheet(environmentId, pet.id).catch(() => null);
  sheetCache.set(key, loading);
  void loading.then((url) => {
    if (url === null && sheetCache.get(key) === loading) sheetCache.delete(key);
  });
  while (sheetCache.size > MAX_CACHED_SHEETS) {
    const [oldestKey] = sheetCache.entries().next().value!;
    sheetCache.delete(oldestKey);
  }
  return loading;
}
