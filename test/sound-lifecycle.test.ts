// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FakeAudioContext, installFakeAudio, uninstallFakeAudio, waitForContext } from "./helpers/fake-audio"

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  vi.resetModules()
  vi.useRealTimers()
  localStorage.clear()
  installFakeAudio("suspended")
})

afterEach(() => {
  uninstallFakeAudio()
})

// Turning sound on primes no engine; only playSound builds the graph.
async function enabledPlayer() {
  const kit = await import("../src")
  kit.soundPreference.set(true)
  return kit
}

async function contextAfterFirstSound(kit: Awaited<ReturnType<typeof enabledPlayer>>) {
  kit.playSound("press")
  const context = await waitForContext()
  await vi.waitFor(() => expect(context.state).toBe("running"))
  await vi.waitFor(() => expect(context.startedSources().length).toBeGreaterThan(0))
  return context
}

describe("sound switch as the playback arbiter", () => {
  it("stops every playing and queued voice the moment sound is switched off", async () => {
    const kit = await enabledPlayer()
    const context = await contextAfterFirstSound(kit)
    const started = context.startedSources().length

    // A second press while the first one is still sounding queues another voice.
    kit.playSound("press")
    await flush()
    expect(context.startedSources().length).toBeGreaterThan(started)
    const queuedStartCount = context.startedSources().length

    kit.soundPreference.set(false)
    await flush()

    expect(context.state).toBe("suspended")
    // Every live bus receives a fade-out, and no voice starts after the switch.
    expect(context.gainNodes().some((node) => node.gain.schedule.some(({ method }) => method === "setTargetAtTime"))).toBe(true)
    await flush()
    expect(context.startedSources().length).toBe(queuedStartCount)
  })

  it("cancels a sound whose engine is still loading, so it never plays later", async () => {
    const kit = await enabledPlayer()
    kit.playSound("press")
    // Flip the switch before the dynamic import of the engine has settled.
    kit.soundPreference.set(false)
    await flush()

    // Even once the (already requested) module finishes loading, no graph is built
    // and no resume/voice is ever scheduled for the cancelled sound.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(FakeAudioContext.instances).toHaveLength(0)
  })

  it("plays new presses normally after sound is switched back on", async () => {
    const kit = await enabledPlayer()
    const first = await contextAfterFirstSound(kit)
    kit.soundPreference.set(false)
    await vi.waitFor(() => expect(first.state).toBe("suspended"))

    kit.soundPreference.set(true)
    const sourcesBefore = first.startedSources().length
    kit.playSound("toggle")
    await vi.waitFor(() => expect(first.state).toBe("running"))
    await vi.waitFor(() => expect(first.startedSources().length).toBeGreaterThan(sourcesBefore))
  })

  it("ignores presses while disabled even after an engine was previously loaded", async () => {
    const kit = await enabledPlayer()
    const context = await contextAfterFirstSound(kit)
    kit.soundPreference.set(false)
    await flush()

    const sources = context.startedSources().length
    const resumes = context.resumeCalls
    expect(kit.playSound("press")).toBeTypeOf("function")
    await flush()
    expect(context.startedSources().length).toBe(sources)
    expect(context.resumeCalls).toBe(resumes)
  })

  it("silences live voices when configureSound resets the preference back to off", async () => {
    // A config whose default is on, with no stored reader choice yet.
    const kit = await import("../src")
    kit.configureSound({ defaultOn: true, storageKey: "test:sound-lifecycle" })
    expect(kit.soundPreference.get()).toBe(true)
    const context = await contextAfterFirstSound(kit)
    const started = context.startedSources().length

    // Reapplying config invalidates the cached preference; with nothing stored it
    // falls back to defaultOn: false, an on -> off transition that must silence.
    localStorage.removeItem("test:sound-lifecycle")
    kit.configureSound({ defaultOn: false, storageKey: "test:sound-lifecycle" })
    expect(kit.soundPreference.get()).toBe(false)
    await flush()
    expect(context.state).toBe("suspended")
    expect(context.startedSources().length).toBe(started)
  })
})

describe("the stop handle returned by playSound", () => {
  it("is safe to call before the engine has ever loaded", async () => {
    const kit = await enabledPlayer()
    const stop = kit.playSound("press")
    expect(() => stop()).not.toThrow()
    // Let the requested module finish loading: the cancelled voice never reaches it.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(FakeAudioContext.instances).toHaveLength(0)
  })

  it("is safe to call while the engine module is still loading", async () => {
    const kit = await enabledPlayer()
    const stop = kit.playSound("press")
    stop()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(FakeAudioContext.instances).toHaveLength(0)
  })

  it("fades and disconnects the voice after the engine has loaded", async () => {
    const kit = await enabledPlayer()
    kit.playSound("press")
    const context = await waitForContext()
    await vi.waitFor(() => expect(context.startedSources().length).toBeGreaterThan(0))
    const gainNodesBefore = context.gainNodes().length

    const stop = kit.playSound("press")
    await vi.waitFor(() => expect(context.gainNodes().length).toBeGreaterThan(gainNodesBefore))
    // Gains created by the second play() call: its voice bus plus envelope gains.
    const voiceGains = context.gainNodes().slice(gainNodesBefore)
    const fadeSchedules = () =>
      voiceGains.reduce((total, node) => total + node.gain.schedule.filter(({ method }) => method === "setTargetAtTime").length, 0)

    stop()
    expect(fadeSchedules()).toBe(1)
    await vi.waitFor(() => expect(voiceGains.some((node) => node.disconnectCalls > 0)).toBe(true))

    // Stopping twice is a no-op, not a second fade.
    stop()
    expect(fadeSchedules()).toBe(1)
  })

  it("never lets a blocked resume resolve into a voice that was stopped while queued", async () => {
    // Every newly constructed context holds its resume() promise until released.
    installFakeAudio("suspended", true)
    const kit = await enabledPlayer()
    const stop = kit.playSound("press")
    const context = await waitForContext()
    expect(context.state).toBe("suspended")

    stop()
    context.releaseResume()
    await vi.waitFor(() => expect(context.state).toBe("running"))
    await flush()
    expect(context.startedSources()).toHaveLength(0)
  })
})

describe("idle suspension after long silence", () => {
  it("still suspends on the existing idle rule and resumes on the next press", async () => {
    const kit = await enabledPlayer()
    const context = await contextAfterFirstSound(kit)
    expect(context.state).toBe("running")

    // MIN_IDLE_SECONDS (4s) plus the 0.5s margin, with real timers.
    await vi.waitFor(() => expect(context.state).toBe("suspended"), { timeout: 6000 })
    const suspends = context.suspendCalls

    const sources = context.startedSources().length
    kit.playSound("boot")
    await vi.waitFor(() => expect(context.state).toBe("running"))
    expect(context.resumeCalls).toBeGreaterThan(0)
    await vi.waitFor(() => expect(context.startedSources().length).toBeGreaterThan(sources))

    // Staying quiet again re-arms the same suspension rule.
    await vi.waitFor(() => expect(context.suspendCalls).toBeGreaterThan(suspends), { timeout: 6000 })
    expect(context.state).toBe("suspended")
  }, 15000)

  it("cancels a pending idle suspension when sound is switched off", async () => {
    const kit = await enabledPlayer()
    const context = await contextAfterFirstSound(kit)

    kit.soundPreference.set(false)
    await flush()
    expect(context.state).toBe("suspended")
    const suspends = context.suspendCalls

    // Past the point where the old idle timer (>= 4s) would otherwise have fired.
    await new Promise((resolve) => setTimeout(resolve, 4700))
    expect(context.suspendCalls).toBe(suspends)
    expect(context.state).toBe("suspended")
  }, 7000)
})
