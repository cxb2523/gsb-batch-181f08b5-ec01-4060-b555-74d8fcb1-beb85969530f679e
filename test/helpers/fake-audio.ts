// Recordable stand-in for the Web Audio graph the engine drives, so lifecycle
// tests can observe state changes and started voices without real hardware.

class FakeAudioParam {
  value: number
  readonly schedule: Array<{ method: string; args: number[] }> = []

  constructor(value = 0) {
    this.value = value
  }

  setValueAtTime(value: number, time: number): FakeAudioParam {
    this.value = value
    this.schedule.push({ method: "setValueAtTime", args: [value, time] })
    return this
  }

  linearRampToValueAtTime(value: number, time: number): FakeAudioParam {
    this.schedule.push({ method: "linearRampToValueAtTime", args: [value, time] })
    return this
  }

  exponentialRampToValueAtTime(value: number, time: number): FakeAudioParam {
    this.value = value
    this.schedule.push({ method: "exponentialRampToValueAtTime", args: [value, time] })
    return this
  }

  setTargetAtTime(value: number, time: number, constant: number): FakeAudioParam {
    this.value = value
    this.schedule.push({ method: "setTargetAtTime", args: [value, time, constant] })
    return this
  }
}

class FakeAudioNode {
  readonly kind: string
  readonly gain = new FakeAudioParam()
  readonly frequency = new FakeAudioParam()
  readonly Q = new FakeAudioParam()
  readonly threshold = new FakeAudioParam()
  readonly knee = new FakeAudioParam()
  readonly ratio = new FakeAudioParam()
  readonly attack = new FakeAudioParam()
  readonly release = new FakeAudioParam()
  readonly pan = new FakeAudioParam()
  readonly connectedTo: FakeAudioNode[] = []
  disconnectCalls = 0
  startCalls = 0
  stopCalls = 0
  type = ""
  buffer: unknown = null
  loop = false

  constructor(kind: string) {
    this.kind = kind
  }

  connect(destination: FakeAudioNode): FakeAudioNode {
    this.connectedTo.push(destination)
    return destination
  }

  disconnect(): void {
    this.disconnectCalls++
    this.connectedTo.length = 0
  }

  start(): void {
    this.startCalls++
  }

  stop(): void {
    this.stopCalls++
  }
}

type ResumeGate = { promise: Promise<void>; release: () => void }

export class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  static initialState: AudioContextState = "suspended"
  static blockNewInstances = false

  readonly destination = new FakeAudioNode("destination")
  readonly nodes: FakeAudioNode[] = []
  readonly events: string[] = []
  state: AudioContextState
  currentTime = 0
  sampleRate = 44100
  #gate: ResumeGate | null = null

  constructor(options?: { latencyHint?: string }) {
    void options
    this.state = FakeAudioContext.initialState
    if (FakeAudioContext.blockNewInstances) this.blockResume()
    FakeAudioContext.instances.push(this)
  }

  #make(kind: string): FakeAudioNode {
    const node = new FakeAudioNode(kind)
    this.nodes.push(node)
    return node
  }

  createGain(): FakeAudioNode {
    return this.#make("gain")
  }

  createDynamicsCompressor(): FakeAudioNode {
    return this.#make("compressor")
  }

  createStereoPanner(): FakeAudioNode {
    return this.#make("panner")
  }

  createOscillator(): FakeAudioNode {
    return this.#make("oscillator")
  }

  createBufferSource(): FakeAudioNode {
    return this.#make("buffer-source")
  }

  createBiquadFilter(): FakeAudioNode {
    return this.#make("biquad-filter")
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
    return {
      length,
      numberOfChannels: channels,
      sampleRate,
      getChannelData: () => new Float32Array(length),
      copyFromChannel: () => {},
      copyToChannel: () => {},
    } as unknown as AudioBuffer
  }

  resume(): Promise<void> {
    this.events.push("resume")
    if (this.#gate) return this.#gate.promise
    return Promise.resolve().then(() => {
      this.state = "running"
    })
  }

  suspend(): Promise<void> {
    this.events.push("suspend")
    return Promise.resolve().then(() => {
      this.state = "suspended"
    })
  }

  close(): Promise<void> {
    this.events.push("close")
    return Promise.resolve().then(() => {
      this.state = "closed"
    })
  }

  blockResume(): void {
    if (this.#gate) return
    let release = () => {}
    const promise = new Promise<void>((resolve) => {
      release = () => {
        this.state = "running"
        resolve()
      }
    })
    this.#gate = { promise, release: () => release() }
  }

  releaseResume(): void {
    this.#gate?.release()
    this.#gate = null
  }

  startedSources(): FakeAudioNode[] {
    return this.nodes.filter((node) => node.startCalls > 0)
  }

  gainNodes(): FakeAudioNode[] {
    return this.nodes.filter((node) => node.kind === "gain")
  }

  get resumeCalls(): number {
    return this.events.filter((event) => event === "resume").length
  }

  get suspendCalls(): number {
    return this.events.filter((event) => event === "suspend").length
  }
}

export function installFakeAudio(initialState: AudioContextState = "suspended", blocked = false): void {
  FakeAudioContext.instances = []
  FakeAudioContext.initialState = initialState
  FakeAudioContext.blockNewInstances = blocked
  window.AudioContext = FakeAudioContext as unknown as typeof AudioContext
}

export function uninstallFakeAudio(): void {
  FakeAudioContext.blockNewInstances = false
  Reflect.deleteProperty(window, "AudioContext")
}

export function currentContext(): FakeAudioContext {
  const context = FakeAudioContext.instances.at(-1)
  if (!context) throw new Error("no FakeAudioContext was constructed")
  return context
}

export function waitForContext(): Promise<FakeAudioContext> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 1000
    const poll = () => {
      const context = FakeAudioContext.instances.at(-1)
      if (context) resolve(context)
      else if (Date.now() > deadline) reject(new Error("engine never built an AudioContext"))
      else setTimeout(poll, 5)
    }
    poll()
  })
}
