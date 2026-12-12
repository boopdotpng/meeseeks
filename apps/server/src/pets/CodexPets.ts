import {
  type CodexPet,
  CodexPetId,
  type CodexPetSpriteVersion,
  type CodexPetsListResult,
} from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  openMediaFile,
  readMediaFileHeader,
  realPathWithoutNativeResolver,
} from "../assets/MediaFile.ts";

// Mirrors the Codex app's loader: `pets/<id>/pet.json`, plus the legacy `avatars/<id>/avatar.json`.
const PET_SOURCES = [
  { directory: "pets", manifest: "pet.json" },
  { directory: "avatars", manifest: "avatar.json" },
] as const;

const SHEET_WIDTH = 1536;
const SHEET_HEIGHT_BY_VERSION: Record<CodexPetSpriteVersion, number> = {
  1: 1872,
  2: 2288,
  3: 3536,
};
const MAX_MANIFEST_BYTES = 64 * 1024;
const SHEET_HEADER_BYTES = 64;
const MAX_PETS = 200;

const PetManifest = Schema.Struct({
  id: Schema.optional(Schema.String),
  displayName: Schema.optional(Schema.String),
  description: Schema.optional(Schema.NullOr(Schema.String)),
  spriteVersionNumber: Schema.optional(Schema.Literals([1, 2, 3])),
  spritesheetPath: Schema.optional(Schema.String),
});
const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(PetManifest));
const isCodexPetId = Schema.is(CodexPetId);

const nonBlank = (value: string | null | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** `CODEX_HOME/pets`, defaulting to `~/.codex`, the folder the Codex and ChatGPT apps read. */
export const codexHomeDirectory = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const configured = nonBlank((yield* HostProcess.Environment).CODEX_HOME);
  return path.resolve(configured ? expandHomePath(configured, home) : path.join(home, ".codex"));
});

interface ResolvedPet {
  readonly pet: CodexPet;
  readonly spritesheetPath: string;
}

const readPet = Effect.fn("CodexPets.readPet")(function* (
  sourceDir: string,
  id: string,
  manifestName: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!isCodexPetId(id)) return null;
  const petDir = path.join(sourceDir, id);
  const manifestPath = path.join(petDir, manifestName);
  const manifestInfo = yield* fs.stat(manifestPath);
  if (manifestInfo.type !== "File" || Number(manifestInfo.size) > MAX_MANIFEST_BYTES) return null;
  const manifest = decodeManifest(yield* fs.readFileString(manifestPath));
  if (manifest._tag === "None") return null;
  const spriteVersion = manifest.value.spriteVersionNumber ?? 1;
  const requestedSheet = path.resolve(
    petDir,
    nonBlank(manifest.value.spritesheetPath) ?? "spritesheet.webp",
  );
  // The sheet must stay inside the pet's folder, even through a link.
  const canonicalDir = yield* realPathWithoutNativeResolver(petDir);
  const spritesheetPath = yield* realPathWithoutNativeResolver(requestedSheet);
  if (
    canonicalDir === null ||
    spritesheetPath === null ||
    !spritesheetPath.startsWith(canonicalDir + path.sep)
  ) {
    return null;
  }
  const header = yield* openMediaFile(spritesheetPath).pipe(
    Effect.flatMap((file) =>
      file === null
        ? Effect.succeed(null)
        : readMediaFileHeader(spritesheetPath, file, SHEET_HEADER_BYTES).pipe(
            Effect.map((bytes) => ({ bytes, info: file.info })),
          ),
    ),
    Effect.scoped,
  );
  if (header === null) return null;
  const dimensions = readImageDimensions(header.bytes);
  if (
    dimensions?.width !== SHEET_WIDTH ||
    dimensions.height !== SHEET_HEIGHT_BY_VERSION[spriteVersion]
  ) {
    return null;
  }
  const manifestMtime = manifestInfo.mtime._tag === "Some" ? manifestInfo.mtime.value.getTime() : 0;
  const revision = [
    Math.max(manifestMtime, Number(header.info.mtimeMs)),
    header.info.size.toString(),
    header.info.ino.toString(),
  ].join("-");
  return {
    pet: {
      id,
      displayName: nonBlank(manifest.value.displayName) ?? nonBlank(manifest.value.id) ?? id,
      description: nonBlank(manifest.value.description),
      spriteVersion,
      revision,
    },
    spritesheetPath,
  } satisfies ResolvedPet;
});

const readSource = Effect.fn("CodexPets.readSource")(function* (
  codexHome: string,
  source: (typeof PET_SOURCES)[number],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sourceDir = path.join(codexHome, source.directory);
  const entries = yield* fs.readDirectory(sourceDir).pipe(Effect.orElseSucceed(() => []));
  const pets = yield* Effect.forEach(
    entries.slice(0, MAX_PETS),
    (entry) => readPet(sourceDir, entry, source.manifest).pipe(Effect.orElseSucceed(() => null)),
    { concurrency: 8 },
  );
  return pets.filter((pet) => pet !== null);
});

const readAll = Effect.fn("CodexPets.readAll")(function* () {
  const codexHome = yield* codexHomeDirectory;
  const [pets, avatars] = yield* Effect.all(
    PET_SOURCES.map((source) => readSource(codexHome, source)),
  );
  const byId = new Map<string, ResolvedPet>();
  for (const resolved of [...(avatars ?? []), ...(pets ?? [])]) byId.set(resolved.pet.id, resolved);
  return { codexHome, pets: [...byId.values()] };
});

export const listCodexPets = Effect.fn("CodexPets.list")(function* () {
  const path = yield* Path.Path;
  const { codexHome, pets } = yield* readAll();
  return {
    pets: pets
      .map((resolved) => resolved.pet)
      .sort((left, right) => left.displayName.localeCompare(right.displayName)),
    directory: path.join(codexHome, "pets"),
  } satisfies CodexPetsListResult;
});

/** The canonical sprite sheet path for `petId`, or null when it is missing or invalid. */
export const resolveCodexPetSpritesheet = Effect.fn("CodexPets.resolveSpritesheet")(function* (
  petId: string,
) {
  const codexHome = yield* codexHomeDirectory;
  const path = yield* Path.Path;
  for (const source of PET_SOURCES) {
    const resolved = yield* readPet(
      path.join(codexHome, source.directory),
      petId,
      source.manifest,
    ).pipe(Effect.orElseSucceed(() => null));
    if (resolved !== null) return resolved.spritesheetPath;
  }
  return null;
});
