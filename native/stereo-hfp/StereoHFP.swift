// t3-stereo-hfp status [input-name] -> one line describing the headset behind that input
// t3-stereo-hfp hold [input-name]   -> "engaged" or "skipped <reason>". Once engaged it stays
//   until that microphone has stopped (or SIGTERM), then returns the headset to A2DP.
// An empty or missing input name means the system default input. Chromium labels append the
// transport, e.g. "AirPods Pro (Bluetooth)", so a name also matches with a " (…)" suffix.
//
// Opening a Bluetooth headset's microphone normally drops its output to 16 kHz mono or 24 kHz
// HFP. AirPods Pro 2+, AirPods 4 and AirPods Max 2 also support Stereo HFP (48 kHz stereo output
// with the microphone open), which macOS uses only when asked through undocumented
// BTAudioHALPlugin properties before the microphone opens. Adapted from Airband
// (https://tangled.org/kaeden.codes/airband, MIT, Copyright (c) 2026 Kaeden Murphy).

import CoreAudio
import Foundation

private let stereoHFPSupported: AudioObjectPropertySelector = 0x7368_7370  // 'shsp'
// 0 while a connected Bluetooth keyboard, mouse or controller blocks Stereo HFP.
private let stereoHFPAllowed: AudioObjectPropertySelector = 0x7368_616C  // 'shal'
// CFDictionary { "kBluetoothAudioDevicePropertyFormat": 1 } requests Stereo HFP, 0 returns to A2DP.
private let bluetoothFormat: AudioObjectPropertySelector = 0x6274_666F  // 'btfo'
private let currentProfile: AudioObjectPropertySelector = 0x6176_6370  // 'avcp'
private let profileA2DP: UInt32 = 0x7461_636C  // 'tacl'
private let profileSCO: UInt32 = 0x7473_636F  // 'tsco'

private func address(
  _ selector: AudioObjectPropertySelector,
  _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

private func uint32(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32? {
  var addr = address(selector)
  var value: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &value) == noErr ? value : nil
}

private func string(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
  var addr = address(selector)
  var value: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &value) == noErr else { return nil }
  return value?.takeRetainedValue() as String?
}

private func ids(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> [AudioObjectID] {
  var addr = address(selector)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(id, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
  var values = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  return AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &values) == noErr ? values : []
}

private func sampleRate(_ id: AudioObjectID) -> Double {
  var addr = address(kAudioDevicePropertyNominalSampleRate)
  var value: Float64 = 0
  var size = UInt32(MemoryLayout<Float64>.size)
  return AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &value) == noErr ? value : 0
}

private func hasStreams(_ id: AudioObjectID, _ scope: AudioObjectPropertyScope) -> Bool {
  var addr = address(kAudioDevicePropertyStreams, scope)
  var size: UInt32 = 0
  return AudioObjectGetPropertyDataSize(id, &addr, 0, nil, &size) == noErr && size > 0
}

private func isBluetooth(_ id: AudioObjectID) -> Bool {
  let transport = uint32(id, kAudioDevicePropertyTransportType)
  return transport == kAudioDeviceTransportTypeBluetooth || transport == kAudioDeviceTransportTypeBluetoothLE
}

private func isRunning(_ id: AudioObjectID) -> Bool {
  uint32(id, kAudioDevicePropertyDeviceIsRunningSomewhere) == 1
}

private func fourCC(_ value: UInt32?) -> String {
  guard let value else { return "none" }
  let bytes = [24, 16, 8, 0].map { UInt8((value >> $0) & 0xFF) }
  return String(bytes: bytes, encoding: .ascii) ?? String(value)
}

private func inputDevice(named name: String) -> AudioObjectID? {
  if name.isEmpty {
    let id = uint32(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice)
    return id.flatMap { $0 == 0 ? nil : $0 }
  }
  return ids(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDevices).first { id in
    guard hasStreams(id, kAudioObjectPropertyScopeInput), let deviceName = string(id, kAudioObjectPropertyName)
    else { return false }
    return name == deviceName || name.hasPrefix(deviceName + " (")
  }
}

/// The headset's output device, which carries the Stereo HFP properties for its microphone.
private func headsetOutput(for input: AudioObjectID) -> AudioObjectID? {
  guard isBluetooth(input) else { return nil }
  if hasStreams(input, kAudioObjectPropertyScopeOutput) { return input }
  let inputUID = string(input, kAudioDevicePropertyDeviceUID)
  return ids(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDevices).first { id in
    guard id != input, isBluetooth(id), hasStreams(id, kAudioObjectPropertyScopeOutput) else { return false }
    if ids(id, kAudioDevicePropertyRelatedDevices).contains(input) { return true }
    guard let uid = string(id, kAudioDevicePropertyDeviceUID), uid.hasSuffix(":output") else { return false }
    return inputUID == uid.dropLast(":output".count) + ":input"
  }
}

@discardableResult
private func setFormat(_ output: AudioObjectID, _ value: UInt32) -> OSStatus {
  var addr = address(bluetoothFormat)
  let dictionary = ["kBluetoothAudioDevicePropertyFormat": NSNumber(value: value)] as NSDictionary as CFDictionary
  var reference = Unmanaged.passUnretained(dictionary)
  return withExtendedLifetime(dictionary) {
    AudioObjectSetPropertyData(output, &addr, 0, nil, UInt32(MemoryLayout<Unmanaged<CFDictionary>>.size), &reference)
  }
}

private func waitFor(_ timeout: TimeInterval, every interval: TimeInterval, _ condition: () -> Bool) -> Bool {
  let deadline = Date().addingTimeInterval(timeout)
  while !condition() {
    if Date() >= deadline { return false }
    Thread.sleep(forTimeInterval: interval)
  }
  return true
}

private func say(_ line: String) {
  FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

private func status(_ name: String) {
  guard let input = inputDevice(named: name) else { return say("no input") }
  let inputName = string(input, kAudioObjectPropertyName) ?? "?"
  guard let output = headsetOutput(for: input) else { return say("\(inputName): not a Bluetooth headset") }
  var addr = address(bluetoothFormat)
  var settable: DarwinBoolean = false
  AudioObjectIsPropertySettable(output, &addr, &settable)
  say(
    "\(inputName): shsp=\(uint32(output, stereoHFPSupported).map(String.init) ?? "none")"
      + " shal=\(uint32(output, stereoHFPAllowed).map(String.init) ?? "none")"
      + " btfo-settable=\(settable.boolValue) avcp=\(fourCC(uint32(output, currentProfile)))"
      + " rate=\(Int(sampleRate(output))) input-running=\(isRunning(input))")
}

private func hold(_ name: String) -> Never {
  func skip(_ reason: String) -> Never {
    say("skipped \(reason)")
    exit(0)
  }
  guard let input = inputDevice(named: name), let output = headsetOutput(for: input) else {
    skip("not a Bluetooth headset")
  }
  guard uint32(output, stereoHFPSupported) == 1 else { skip("no Stereo HFP support") }
  guard uint32(output, stereoHFPAllowed) != 0 else { skip("blocked by a Bluetooth keyboard, mouse or controller") }
  // Already in SCO means another app has the microphone open; BTAudioHALPlugin ignores btfo=1 then.
  let profile = uint32(output, currentProfile)
  guard profile == profileA2DP else { skip("profile \(fourCC(profile))") }
  let status = setFormat(output, 1)
  guard status == noErr else { skip("btfo=1 failed (\(status))") }

  // The plugin switches asynchronously; opening the microphone before 'tsco' races it.
  _ = waitFor(1.5, every: 0.025) { uint32(output, currentProfile) == profileSCO }
  Thread.sleep(forTimeInterval: 0.06)
  say("engaged \(Int(sampleRate(output)))")

  func release() -> Never {
    // BTAudioHALPlugin ignores btfo=0 while the headset's input still has IO running.
    _ = waitFor(0.3, every: 0.02) { !isRunning(input) }
    Thread.sleep(forTimeInterval: 0.06)
    setFormat(output, 0)
    _ = waitFor(1, every: 0.02) { uint32(output, currentProfile) != profileSCO }
    exit(0)
  }

  for signalNumber in [SIGTERM, SIGINT, SIGHUP] {
    signal(signalNumber, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: signalNumber, queue: .main)
    source.setEventHandler { release() }
    source.resume()
    signalSources.append(source)
  }

  // Wait for the caller to open the microphone, then release once it has been closed for a second.
  let started = Date()
  var opened = false
  var idleSince: Date?
  let timer = DispatchSource.makeTimerSource(queue: .main)
  timer.schedule(deadline: .now() + 0.2, repeating: 0.2)
  timer.setEventHandler {
    if !isAlive(output) { exit(0) }
    let now = Date()
    if isRunning(input) {
      opened = true
      idleSince = nil
    } else if !opened {
      if now.timeIntervalSince(started) > 15 { release() }
    } else if let since = idleSince {
      if now.timeIntervalSince(since) >= 1 { release() }
    } else {
      idleSince = now
    }
  }
  timer.resume()
  signalSources.append(timer)
  dispatchMain()
}

private func isAlive(_ id: AudioObjectID) -> Bool {
  uint32(id, kAudioDevicePropertyDeviceIsAlive) == 1
}

private var signalSources: [DispatchSourceProtocol] = []

@main
struct StereoHFP {
  static func main() {
    let arguments = Array(CommandLine.arguments.dropFirst())
    let name = arguments.count > 1 ? arguments[1] : ""
    switch arguments.first {
    case "status": status(name)
    case "hold": hold(name)
    default:
      FileHandle.standardError.write(Data("Usage: t3-stereo-hfp status|hold [input-name]\n".utf8))
      exit(64)
    }
  }
}
