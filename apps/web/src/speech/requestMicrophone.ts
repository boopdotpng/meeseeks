import { isSystemDefaultDeviceId } from "./microphoneOrder";

/** AirPods must switch to Stereo HFP before their microphone opens, or playback drops to call quality. */
async function prepareStereoHfp(microphoneId: string) {
  const prepare = window.desktopBridge?.prepareStereoHfp;
  if (!prepare) return;
  let inputName = "";
  if (!isSystemDefaultDeviceId(microphoneId)) {
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    inputName = devices.find((device) => device.deviceId === microphoneId)?.label ?? "";
    // Labels stay hidden until microphone permission; never switch a headset that may not record.
    if (!inputName) return;
  }
  await prepare(inputName).catch(() => false);
}

export async function requestMicrophone(
  microphoneId: string,
  signal?: AbortSignal,
): Promise<MediaStream> {
  await prepareStereoHfp(microphoneId);
  signal?.throwIfAborted();
  const constraints = { audio: microphoneId ? { deviceId: { exact: microphoneId } } : true };
  const open = async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      const name = typeof error === "object" && error !== null && "name" in error ? error.name : "";
      if (!microphoneId || (name !== "OverconstrainedError" && name !== "NotFoundError"))
        throw error;
      signal?.throwIfAborted();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    if (signal?.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      signal.throwIfAborted();
    }
    return stream;
  };
  try {
    return await open();
  } catch (error) {
    const desktop = window.desktopBridge;
    if (
      signal?.aborted ||
      !(error instanceof DOMException) ||
      (error.name !== "NotFoundError" && error.name !== "NotReadableError") ||
      desktop?.getClientPlatform() !== "linux" ||
      !(await desktop.restartAudioService?.().catch(() => false))
    )
      throw error;
    signal?.throwIfAborted();
    return open();
  }
}
