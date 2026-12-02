import { check, DEV } from "../development-checks"
import { hasUserActivation, isBrowser } from "../environment"
import type { SoundConfig, SoundName, SoundOptions } from "../schema"
import { applySoundConfig, isSoundEnabled, soundPreference, soundVolume } from "./sound-store"

export type { SoundConfig, SoundName, SoundOptions }

type SoundEngine = typeof import("./sound-engine")

const noop = () => {}
let engine: Promise<SoundEngine> | null = null
// Stops handed out by playSound(), so a preference flip can silence sounds still loading.
const activeStops = new Set<() => void>()
let lastEnabled = isBrowser() && isSoundEnabled()

function loadEngine(): Promise<SoundEngine> {
  if (engine) return engine
  const loading = import("./sound-engine").then((loaded) => {
    loaded.setVolume(soundVolume())
    return loaded
  })
  loading.catch(() => {
    if (engine === loading) engine = null
  })
  engine = loading
  return loading
}

function forget(stop: () => void): void {
  activeStops.delete(stop)
}

function silence(): void {
  const stops = [...activeStops]
  activeStops.clear()
  for (const stop of stops) stop()
  // Stops queued for dynamic import never reach the engine once their flag is set;
  // the engine itself also drops every voice and its pending timers.
  engine?.then((loaded) => loaded.stopAll(), noop)
}

// Both soundPreference.set() and configureSound() land here, so this sees every
// real on -> off transition regardless of which API caused it.
soundPreference.subscribe(() => {
  if (!isBrowser()) return
  const enabled = isSoundEnabled()
  if (enabled === lastEnabled) return
  lastEnabled = enabled
  if (!enabled) silence()
})

export function configureSound(next: SoundConfig): void {
  if (DEV) check("soundConfig", next, "configureSound() was given settings it cannot use")
  applySoundConfig(next)
  engine?.then((loaded) => loaded.setVolume(soundVolume()), noop)
}

export function primeSound(): void {
  if (!engine && isBrowser() && isSoundEnabled()) loadEngine().catch(noop)
}

export function playSound(name: SoundName, options?: SoundOptions): () => void {
  if (DEV) check("soundName", name, `playSound("${String(name)}") is not a sound isokit has`)
  if (DEV && options) check("soundOptions", options, `playSound("${String(name)}") was given options it cannot use`)
  if (!isBrowser() || !isSoundEnabled() || !hasUserActivation()) return noop
  let stopped = false
  let stop = noop
  const handle = () => {
    if (stopped) return
    stopped = true
    forget(handle)
    stop()
  }
  activeStops.add(handle)
  loadEngine().then(
    (loaded) => {
      if (stopped || !isSoundEnabled()) return
      stop = loaded.play(name, options)
    },
    () => {
      forget(handle)
    },
  )
  return handle
}
