import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * A pet folder name under Codex's `pets` directory, which is also its id. The Codex app uses the
 * same folder name (as `custom:<name>`), so pets made for Codex work unchanged.
 */
export const CodexPetId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(255),
  Schema.isPattern(/^(?!\.)[^/\\]+$/u),
);
export type CodexPetId = typeof CodexPetId.Type;

/** v1 has the nine animation rows, v2 adds sixteen look directions, v3 uses 4-frame rows. */
export const CodexPetSpriteVersion = Schema.Literals([1, 2, 3]);
export type CodexPetSpriteVersion = typeof CodexPetSpriteVersion.Type;

export const CodexPet = Schema.Struct({
  id: CodexPetId,
  displayName: TrimmedNonEmptyString,
  description: Schema.NullOr(Schema.String),
  spriteVersion: CodexPetSpriteVersion,
  /** Changes when the manifest or sprite sheet changes, so clients can cache the image. */
  revision: TrimmedNonEmptyString,
});
export type CodexPet = typeof CodexPet.Type;

export const CodexPetsListInput = Schema.Struct({});
export type CodexPetsListInput = typeof CodexPetsListInput.Type;

export const CodexPetsListResult = Schema.Struct({
  pets: Schema.Array(CodexPet),
  /** Where the server looks, so an empty list can say where to put pets. */
  directory: Schema.String,
});
export type CodexPetsListResult = typeof CodexPetsListResult.Type;
