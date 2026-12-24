import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

// The helper waits up to 1.5 s for the headset to finish switching.
const PREPARE_TIMEOUT = Duration.seconds(3);

/**
 * Keeps AirPods (Pro 2+, 4, Max 2) at 48 kHz stereo while their microphone records. Must run
 * before the microphone opens: the helper switches the headset to Stereo HFP, then returns it to
 * A2DP on its own once the microphone has stopped, so callers never release anything.
 */
export class StereoHfp extends Context.Service<
  StereoHfp,
  {
    /** `inputName` is the microphone's label, or empty for the system default input. */
    readonly prepare: (inputName: string) => Effect.Effect<boolean>;
  }
>()("@t3tools/desktop/speech/StereoHfp") {}

export const layer = Layer.effect(
  StereoHfp,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const hostEnvironment = yield* HostProcess.Environment;
    const scope = yield* Scope.Scope;

    let helper: string | undefined;
    if (environment.platform === "darwin") {
      const candidate = environment.isPackaged
        ? environment.path.join(environment.resourcesPath, "stereo-hfp", "t3-stereo-hfp")
        : environment.path.join(
            environment.rootDir,
            "native",
            "stereo-hfp",
            "build",
            environment.processArch,
            "t3-stereo-hfp",
          );
      if (yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false)))
        helper = candidate;
    }

    // One helper holds the headset at a time; a second recording joins it.
    let holding: Deferred.Deferred<boolean> | undefined;

    const prepare = Effect.fn("StereoHfp.prepare")(function* (inputName: string) {
      if (helper === undefined) return false;
      let ready = holding;
      if (ready === undefined) {
        const started = yield* Deferred.make<boolean>();
        ready = started;
        holding = started;
        yield* Effect.scoped(
          Effect.gen(function* () {
            // Closing the scope sends SIGTERM, which the helper answers by returning to A2DP.
            const handle = yield* spawner.spawn(
              ChildProcess.make(helper, ["hold", inputName], {
                stdin: "ignore",
                env: hostEnvironment,
              }),
            );
            yield* handle.stdout.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.runForEach((line) =>
                Deferred.succeed(started, line.startsWith("engaged")).pipe(
                  Effect.andThen(
                    line.startsWith("skipped")
                      ? Effect.logDebug("Stereo HFP skipped", { reason: line.slice(8) })
                      : Effect.void,
                  ),
                ),
              ),
            );
            yield* handle.exitCode;
          }),
        ).pipe(
          Effect.catch((cause) => Effect.logWarning("Stereo HFP helper did not run", { cause })),
          Effect.ensuring(
            Effect.suspend(() => {
              if (holding === started) holding = undefined;
              return Deferred.succeed(started, false);
            }),
          ),
          Effect.forkIn(scope),
        );
      }
      return yield* Deferred.await(ready).pipe(
        Effect.timeoutOrElse({ duration: PREPARE_TIMEOUT, orElse: () => Effect.succeed(false) }),
      );
    });

    return StereoHfp.of({ prepare });
  }),
);
