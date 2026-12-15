import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- The Swift compiler targets the actual host; this script has no Effect runtime.
const hostArch = process.arch;
// oxlint-disable-next-line t3code/no-global-process-runtime -- These helpers use frameworks that exist only in the macOS SDK.
const hostPlatform = process.platform;

const { values } = NodeUtil.parseArgs({
  options: { "output-dir": { type: "string" }, arch: { type: "string", default: hostArch } },
});
// Packaging passes --output-dir and must not ship without the helpers; dev builds only lose the features.
const required = values["output-dir"] !== undefined;

const helpers = [
  {
    directory: "apple-speech",
    binary: "t3-apple-speech",
    sources: ["AppleSpeech.swift", "AppleSpeechEngine.swift"],
    minimumMacOS: "26.0",
    requirement: "Building the Apple Speech helper requires Xcode 26 or later.",
    skipped:
      "Skipping the Apple Speech helper (needs Xcode 26 or later); on-device Mac dictation is unavailable in this build.",
  },
  {
    directory: "stereo-hfp",
    binary: "t3-stereo-hfp",
    sources: ["StereoHFP.swift"],
    minimumMacOS: "15.0",
    requirement: "Could not build the Stereo HFP helper.",
    skipped:
      "Skipping the Stereo HFP helper; AirPods drop to call quality while dictating in this build.",
  },
];

if (hostPlatform !== "darwin") {
  if (required) throw new Error("The macOS helpers can only be built on macOS.");
} else {
  const targets = { arm64: ["arm64"], x64: ["x86_64"], universal: ["arm64", "x86_64"] }[
    values.arch
  ];
  if (targets === undefined) throw new Error(`Unsupported macOS architecture: ${values.arch}`);
  for (const helper of helpers) {
    const root = NodeURL.fileURLToPath(
      new URL(`../../../native/${helper.directory}/`, import.meta.url),
    );
    const sources = helper.sources.map((file) => NodePath.resolve(root, file));
    const output = values["output-dir"]
      ? NodePath.resolve(values["output-dir"], helper.directory, helper.binary)
      : NodePath.resolve(root, "build", values.arch, helper.binary);
    let current = false;
    try {
      current =
        NodeFS.statSync(output).mtimeMs >=
        Math.max(
          ...sources.map((source) => NodeFS.statSync(source).mtimeMs),
          NodeFS.statSync(NodeURL.fileURLToPath(import.meta.url)).mtimeMs,
        );
    } catch {}
    if (current) continue;
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const temporary = `${output}.${process.pid}.tmp`;
    const slices = targets.map((target) => `${temporary}.${target}`);
    try {
      targets.forEach((target, index) =>
        NodeChildProcess.execFileSync(
          "xcrun",
          [
            "swiftc",
            "-O",
            "-swift-version",
            "5",
            "-parse-as-library",
            "-target",
            `${target}-apple-macos${helper.minimumMacOS}`,
            ...sources,
            "-o",
            slices[index],
          ],
          { stdio: "inherit" },
        ),
      );
      NodeChildProcess.execFileSync("xcrun", ["lipo", "-create", ...slices, "-output", temporary], {
        stdio: "inherit",
      });
      NodeFS.renameSync(temporary, output);
    } catch (cause) {
      if (required) throw new Error(helper.requirement, { cause });
      console.warn(helper.skipped);
    } finally {
      for (const file of [temporary, ...slices]) NodeFS.rmSync(file, { force: true });
    }
  }
}
