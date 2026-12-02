import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { YuKumo } from "./YuKumo.ts";
import { FilterChain } from "./filters/FilterChain.ts";
import { Node } from "./node/Node.ts";
import { MemoryStorage } from "./storage/MemoryStorage.ts";
import { decodeTrackInfo, encodeTrackInfo } from "./tracks/TrackEncoder.ts";
import type { PlayerJson } from "./player/Player.ts";
import type { TrackData, TrackInfo } from "./types/protocol.ts";

/** A valid snapshot track whose server-issued `encoded` is arbitrary ("enc-*"). */
function makeTrack(id: string, overrides: Partial<TrackInfo> = {}): TrackData {
  const info: TrackInfo = {
    identifier: id,
    isSeekable: true,
    author: "Artist",
    length: 200000,
    isStream: false,
    position: 0,
    title: `Track ${id}`,
    uri: `https://example.com/${id}`,
    sourceName: "youtube",
    artworkUrl: null,
    isrc: null,
    ...overrides,
  };
  // Real, decodable server-issued encoding so a snapshot track is valid input
  // for the local re-encoder.
  return { encoded: encodeTrackInfo(info), info, pluginInfo: {}, userData: {} } as TrackData;
}

/** A snapshot track whose server-issued `encoded` we control verbatim ("enc-*"). */
function rawTrack(id: string, encoded: string): TrackData {
  return { ...makeTrack(id), encoded };
}

function makeSnapshot(guildId: string, overrides: Partial<PlayerJson> = {}): PlayerJson {
  return {
    guildId,
    voiceChannelId: "vc1",
    textChannelId: null,
    status: "playing",
    paused: false,
    volume: 80,
    position: 42000,
    repeatMode: "queue",
    autoplay: false,
    stayInVc: true,
    nodeId: "main",
    queue: {
      tracks: [makeTrack("t1")],
      history: [],
      currentIndex: 0,
      repeatMode: "queue",
    },
    filters: {},
    voiceState: { sessionId: null, channelId: null, endpoint: null, token: null },
    ...overrides,
  };
}

/**
 * Two connected nodes with distinct capabilities:
 * - "nl" is NodeLink with the full extra-filter set.
 * - "ll" is plain Lavalink that reports a truncated filter list.
 * Encodings produced by one node are never valid on the other, so the tests
 * assert the recovery path re-encodes instead of forwarding the old string.
 */
function makeKumo(storage: MemoryStorage = new MemoryStorage()): {
  kumo: YuKumo;
  nl: Node;
  ll: Node;
} {
  const kumo = new YuKumo({
    nodes: [
      { host: "h", port: 1, password: "p", name: "nl", type: "nodelink" },
      { host: "h", port: 2, password: "p", name: "ll", type: "lavalink" },
    ],
    userId: "bot",
    storageAdapter: storage,
    // A gateway dispatcher lets restorePlayers() call player.connect(). Without
    // one, a real voice handshake would never complete in tests.
    send: () => undefined,
    resuming: { enabled: true, persistPlayers: true, restoreTimeoutMs: 5000 },
  } as never);

  const nl = kumo.getNode("nl")!;
  const ll = kumo.getNode("ll")!;
  for (const [node, sessionId] of [
    [nl, "sess-nl"],
    [ll, "sess-ll"],
  ] as const) {
    Object.defineProperty(node.ws, "state", { get: () => "connected", configurable: true });
    Object.defineProperty(node.ws, "sessionId", { get: () => sessionId, configurable: true });
    Object.defineProperty(node.ws, "resumed", { get: () => false, configurable: true });
    node.rest.sessionId = sessionId;
    vi.spyOn(node.rest, "updatePlayer").mockResolvedValue({} as never);
    vi.spyOn(node.rest, "destroyPlayer").mockResolvedValue(undefined as never);
    vi.spyOn(node.rest, "getPlayer").mockResolvedValue(null);
  }

  // NodeLink resolves its full extra-filter set before /v4/info; Lavalink only
  // the standard ones + whatever it reports. This gives "ll" no extraFilters.
  return { kumo, nl, ll };
}

/**
 * Seeds the voice credentials a restore's play path waits on, so the tests
 * complete without a real Discord handshake. A gateway `send` is also wired in
 * makeKumo so `player.connect()` is a no-op instead of throwing.
 */
function seedVoice(kumo: YuKumo, guildId: string): void {
  kumo.voice.handleVoiceStateUpdate({
    guildId,
    sessionId: "voice-session",
    channelId: "vc1",
    userId: "bot",
  });
  kumo.voice.handleVoiceServerUpdate(guildId, {
    token: "voice-token",
    endpoint: "voice.discord.gg",
  });
}

/** Waits a few macrotasks so a restore's internal awaits settle. */
async function flush(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

function lastPlayPayload(node: Node): Record<string, unknown> | undefined {
  const calls = (node.rest.updatePlayer as ReturnType<typeof vi.fn>).mock.calls as [
    string,
    string,
    Record<string, unknown>,
  ][];
  const withTrack = calls.filter((c) => (c[2] as { track?: { encoded?: unknown } }).track?.encoded != null);
  return withTrack[withTrack.length - 1]?.[2];
}

describe("snapshot recovery: full filter chain rebuild", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  it("rebuilds standard filters AND pluginFilters from the snapshot on the same node", async () => {
    const { kumo, nl } = makeKumo(storage);
    const snapshot = makeSnapshot("g1", {
      nodeId: "nl",
      encodedByNodeId: "nl",
      filters: {
        equalizer: [
          { band: 0, gain: 0.2 },
          { band: 1, gain: 0.15 },
        ],
        timescale: { speed: 1.25, pitch: 1.25, rate: 1.0 },
        pluginFilters: { normalization: { maxAmplitude: 0.75, adaptive: true } },
      },
    });
    await storage.set("yukumo:players:index", ["g1"]);
    await storage.set("yukumo:player:g1", snapshot);
    seedVoice(kumo, "g1");

    await kumo.restorePlayers();
    const player = kumo.getPlayer("g1")!;

    expect(player.filters.has("equalizer")).toBe(true);
    expect(player.filters.has("timescale")).toBe(true);
    expect(player.filters.hasPluginFilter("normalization")).toBe(true);
    expect(player.filters.getPluginFilter("normalization")).toEqual({
      maxAmplitude: 0.75,
      adaptive: true,
    });

    // The rebuilt chain (standard + plugin) is what reaches the target node.
    const payload = lastPlayPayload(nl) ?? {};
    const filters = payload.filters as Record<string, unknown>;
    expect(filters.equalizer).toEqual([
      { band: 0, gain: 0.2 },
      { band: 1, gain: 0.15 },
    ]);
    expect(filters.timescale).toEqual({ speed: 1.25, pitch: 1.25, rate: 1.0 });
    expect(filters.pluginFilters).toEqual({ normalization: { maxAmplitude: 0.75, adaptive: true } });
  });

  it("FilterChain.applyCompatible keeps supported filters and reports dropped names", () => {
    const chain = new FilterChain();
    const dropped = chain.applyCompatible(
      {
        volume: 0.5,
        echo: { delay: 0.2, feedback: 0.4 },
        pluginFilters: { normalization: { maxAmplitude: 0.8 }, mystery: { x: 1 } },
      },
      (name) => !["echo", "mystery"].includes(name),
    );
    expect(chain.has("volume")).toBe(true);
    expect(chain.has("echo")).toBe(false);
    expect(chain.hasPluginFilter("normalization")).toBe(true);
    expect(chain.hasPluginFilter("mystery")).toBe(false);
    expect(dropped.sort()).toEqual(["echo", "mystery"]);
  });
});

describe("snapshot recovery: cross-node migration", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  it("re-encodes tracks with a local encoder instead of reusing the old node's encodings", async () => {
    const { kumo, ll } = makeKumo(storage);
    // Snapshot produced by the NodeLink node, restored onto the Lavalink node
    // (original node forced offline so the pool moves it).
    const snapshot = makeSnapshot("g2", {
      nodeId: "nl",
      encodedByNodeId: "nl",
      queue: {
        tracks: [rawTrack("t1", "enc-t1"), rawTrack("t2", "enc-t2")],
        history: [rawTrack("old", "enc-old")],
        currentIndex: 0,
        repeatMode: "none",
      },
    });
    await storage.set("yukumo:players:index", ["g2"]);
    await storage.set("yukumo:player:g2", snapshot);
    seedVoice(kumo, "g2");
    Object.defineProperty(kumo.getNode("nl")!.ws, "state", { get: () => "disconnected", configurable: true });

    await kumo.restorePlayers();
    const player = kumo.getPlayer("g2")!;
    expect(player.node.id).toBe("ll");

    const played = (lastPlayPayload(ll)?.track as { encoded: string }).encoded;
    expect(played).not.toBe("enc-t1");
    // Decoding the payload reproduces the original track metadata
    expect(decodeTrackInfo(played).identifier).toBe("t1");
    // Every queued track was rebuilt by the local encoder too
    for (const track of player.queue.tracksList) {
      expect(() => decodeTrackInfo(track.encoded)).not.toThrow();
      expect(track.encoded).not.toBe(`enc-${track.info.identifier}`);
      expect(track.encoded).toBe(encodeTrackInfo(track.info));
    }
    expect(player.queue.historyList[0]?.encoded).not.toBe("enc-old");
  });

  it("keeps the full chain where supported, but skips only the capabilities the target lacks", async () => {
    const { kumo, ll } = makeKumo(storage);
    const snapshot = makeSnapshot("g3", {
      nodeId: "nl",
      encodedByNodeId: "nl",
      filters: {
        equalizer: [{ band: 0, gain: 0.3 }],
        echo: { delay: 0.5, feedback: 0.3 }, // NodeLink-only
        pluginFilters: { normalization: { maxAmplitude: 0.7 }, spatial: { rotationHz: 0.2 } },
      },
    });
    await storage.set("yukumo:players:index", ["g3"]);
    await storage.set("yukumo:player:g3", snapshot);
    seedVoice(kumo, "g3");
    Object.defineProperty(kumo.getNode("nl")!.ws, "state", { get: () => "disconnected", configurable: true });

    await kumo.restorePlayers();
    const player = kumo.getPlayer("g3")!;
    expect(player.node.id).toBe("ll");

    // Standard filter survives; NodeLink extras degrade per-filter, not whole-chain
    expect(player.filters.has("equalizer")).toBe(true);
    expect(player.filters.has("echo")).toBe(false);
    expect(player.filters.hasPluginFilter("normalization")).toBe(true);
    expect(player.filters.hasPluginFilter("spatial")).toBe(false);

    const payload = lastPlayPayload(ll)!;
    const filters = payload.filters as Record<string, unknown>;
    expect(filters.equalizer).toEqual([{ band: 0, gain: 0.3 }]);
    expect(filters.echo).toBeUndefined();
    expect(filters.pluginFilters).toEqual({ normalization: { maxAmplitude: 0.7 } });

    // Playback still happened at the saved position — the chain did not fail.
    expect(payload.position).toBe(42000);
    expect(player.status).toBe("playing");
  });

  it("adopting a resumed live session keeps only filters the node can run", async () => {
    const { kumo, nl } = makeKumo(storage);
    const snapshot = makeSnapshot("g9", {
      nodeId: "nl",
      encodedByNodeId: "nl",
      filters: {
        equalizer: [{ band: 0, gain: 0.1 }],
        pluginFilters: { normalization: { maxAmplitude: 0.9 } },
      },
    });
    await storage.set("yukumo:players:index", ["g9"]);
    await storage.set("yukumo:player:g9", snapshot);
    Object.defineProperty(nl.ws, "resumed", { get: () => true, configurable: true });
    (nl.rest.getPlayer as ReturnType<typeof vi.fn>).mockResolvedValue({
      guildId: "g9",
      track: makeTrack("t1"),
      volume: 80,
      paused: false,
      state: { time: 0, position: 61000, connected: true, ping: 10 },
      voice: {},
      filters: {},
    });

    await kumo.restorePlayers();
    const player = kumo.getPlayer("g9")!;
    expect(player.status).toBe("playing");
    expect(player.position).toBeGreaterThanOrEqual(61000);
    // No play request sent — audio never stopped on the resumed session
    expect(lastPlayPayload(nl)).toBeUndefined();
    expect(player.filters.has("equalizer")).toBe(true);
    expect(player.filters.hasPluginFilter("normalization")).toBe(true);
  });
});

describe("Node.supportsPluginFilter capability gating", () => {
  it("answers known names from the type default before /v4/info, assumes unknown supported", () => {
    const nl = new Node({ host: "h", port: 1, password: "p", name: "nl", type: "nodelink" }, "1");
    const ll = new Node({ host: "h", port: 1, password: "p", name: "ll", type: "lavalink" }, "1");
    // NodeLink's default set includes the DSP extras; Lavalink's does not
    expect(nl.supportsPluginFilter("spatial")).toBe(true);
    expect(ll.supportsPluginFilter("spatial")).toBe(false);
    // Arbitrary plugin filter names are assumed supported until info arrives
    expect(ll.supportsPluginFilter("lavadspx-normalization")).toBe(true);
  });

  it("uses the reported filter set once capabilities resolve", async () => {
    const node = new Node({ host: "h", port: 1, password: "p", name: "n", type: "nodelink" }, "1");
    node.rest.getInfo = vi.fn().mockResolvedValue({
      isNodelink: true,
      filters: ["volume", "echo"],
      sourceManagers: [],
    });
    Object.defineProperty(node.ws, "sessionId", { value: "s", writable: true, configurable: true });
    node.ws.eventDispatcher.emit("nodeReady", node.id);
    await vi.waitFor(() => expect(node.capabilities).not.toBeNull());

    expect(node.supportsPluginFilter("echo")).toBe(true);
    expect(node.supportsPluginFilter("spatial")).toBe(false);
    expect(node.supportsPluginFilter("normalization")).toBe(false);
  });
});

describe("Player.setNode re-encodes and drops unsupported plugin filters", () => {
  it("re-encodes queued tracks onto the new node and removes plugin filters it lacks", async () => {
    const makeNode = (name: string, type: "nodelink" | "lavalink"): Node => {
      const node = new Node({ host: "h", port: 1, password: "p", name, type }, "1");
      Object.defineProperty(node.ws, "eventDispatcher", {
        value: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
        configurable: true,
      });
      Object.defineProperty(node.ws, "state", { get: () => "connected", configurable: true });
      node.rest.sessionId = "s";
      node.rest.updatePlayer = vi.fn().mockResolvedValue({});
      node.rest.destroyPlayer = vi.fn().mockResolvedValue(undefined);
      return node;
    };
    const kumo = new YuKumo({ nodes: [], userId: "bot" } as never);
    const nlNode = makeNode("nl", "nodelink");
    const llNode = makeNode("ll", "lavalink");
    const player = kumo.players.create({ guildId: "mv", node: nlNode, voiceChannelId: "vc" });
    player.setVoiceState({ sessionId: "vs", channelId: "vc", endpoint: "ep", token: "tok" });
    player.queue.enqueue(rawTrack("a", "enc-a") as never);
    player.queue.start();
    player.filters.setPluginFilter("spatial", { rotationHz: 0.2 });
    player.filters.setBassBoost("medium");
    Object.assign(player, { _status: "playing" });

    await player.setNode(llNode);

    // The re-encoded (real) string reached the new node, not "enc-a"
    const played = (lastPlayPayload(llNode)?.track as { encoded: string }).encoded;
    expect(played).not.toBe("enc-a");
    expect(decodeTrackInfo(played).identifier).toBe("a");
    // NodeLink-only plugin filter dropped, standard filter kept
    expect(player.filters.hasPluginFilter("spatial")).toBe(false);
    expect(player.filters.has("equalizer")).toBe(true);
    // Old node told to stop streaming this guild
    expect(nlNode.rest.destroyPlayer).toHaveBeenCalledWith("s", "mv");
  });
});

describe("snapshot recovery: concurrency & lifecycle", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Parks `updatePlayer` until released; used to hold a restore mid-flight. */
  async function parkNode(_kumo: YuKumo, node: Node): Promise<() => void> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    (node.rest.updatePlayer as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      await gate;
      return {};
    });
    return release;
  }

  it("concurrent restores for the same guild create exactly one player", async () => {
    const { kumo, nl } = makeKumo(storage);
    const snapshot = makeSnapshot("g4", { nodeId: "nl", encodedByNodeId: "nl" });
    await storage.set("yukumo:players:index", ["g4"]);
    await storage.set("yukumo:player:g4", snapshot);
    seedVoice(kumo, "g4");

    const [a, b] = await Promise.all([kumo.restorePlayers(), kumo.restorePlayers()]);
    expect(a + b).toBe(1);
    expect(kumo.players.getAll().filter((p) => p.guildId === "g4")).toHaveLength(1);
    expect(nl.playerCount).toBe(1);
    // Exactly one play request for the guild (voice-update PATCHes aside)
    const playCalls = (nl.rest.updatePlayer as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c) => (c[2] as { track?: { encoded?: unknown } }).track?.encoded != null,
    );
    expect(playCalls).toHaveLength(1);
  });

  it("a competing createPlayer never observes two players for one guild", async () => {
    const { kumo, nl } = makeKumo(storage);
    const snapshot = makeSnapshot("g5", { nodeId: "nl", encodedByNodeId: "nl" });
    await storage.set("yukumo:players:index", ["g5"]);
    await storage.set("yukumo:player:g5", snapshot);
    // Seed credentials BEFORE the restore so its play path can complete.
    seedVoice(kumo, "g5");

    const release = await parkNode(kumo, nl);
    const restoreP = kumo.restorePlayers();
    // Wait until the restore actually created its player (now parked).
    await flush();
    expect(kumo.players.has("g5")).toBe(true);
    expect(nl.playerCount).toBe(1);

    // A user tries to create a player for the same guild while the restore
    // still holds it — it must wait for the restore, not double-create.
    const created = kumo.createPlayer({ guildId: "g5", voiceChannelId: "vc1" });
    await flush();
    // Still exactly one player while the restore is parked
    expect(kumo.players.getAll().filter((p) => p.guildId === "g5")).toHaveLength(1);
    expect(nl.playerCount).toBe(1);

    release();
    await restoreP;
    const player = await created;
    expect(player).toBe(kumo.getPlayer("g5"));
    expect(player.guildId).toBe("g5");
    expect(kumo.players.getAll().filter((p) => p.guildId === "g5")).toHaveLength(1);
    expect(nl.playerCount).toBe(1);
  });

  it("restores a snapshot whose track info is not locally re-encodable without crashing", async () => {
    const { kumo, ll } = makeKumo(storage);
    // NodeLink-issued encoding with info fields the local encoder can still
    // fill defaults for (missing uri/isrc below) — migration must not throw.
    const partial = rawTrack("p1", "enc-p1");
    const snapshot = makeSnapshot("gc", {
      nodeId: "nl",
      encodedByNodeId: "nl",
      queue: {
        tracks: [
          {
            ...partial,
            info: { ...partial.info, uri: null, artworkUrl: null, isrc: null } as never,
          },
        ],
        history: [],
        currentIndex: 0,
        repeatMode: "none",
      },
    });
    await storage.set("yukumo:players:index", ["gc"]);
    await storage.set("yukumo:player:gc", snapshot);
    seedVoice(kumo, "gc");
    Object.defineProperty(kumo.getNode("nl")!.ws, "state", { get: () => "disconnected", configurable: true });

    await expect(kumo.restorePlayers()).resolves.toBe(1);
    const player = kumo.getPlayer("gc")!;
    expect(player.node.id).toBe("ll");
    const played = (lastPlayPayload(ll)?.track as { encoded: string }).encoded;
    expect(decodeTrackInfo(played).identifier).toBe("p1");
    expect(decodeTrackInfo(played).uri).toBeNull();
  });

  it("a restore that fails releases its player, node count and stale snapshot", async () => {
    const { kumo, nl } = makeKumo(storage);
    const snapshot = makeSnapshot("g6", { nodeId: "nl", encodedByNodeId: "nl" });
    await storage.set("yukumo:players:index", ["g6"]);
    await storage.set("yukumo:player:g6", snapshot);
    seedVoice(kumo, "g6");

    const failure = new Error("node rejected play");
    (nl.rest.updatePlayer as ReturnType<typeof vi.fn>).mockRejectedValue(failure);

    const restored = await kumo.restorePlayers();
    expect(restored).toBe(0);

    // Half-built player released: no map entry, node count back to zero
    expect(kumo.getPlayer("g6")).toBeUndefined();
    expect(nl.playerCount).toBe(0);
    // Stale snapshot + index pruned so later playback is not polluted
    expect(await storage.get("yukumo:player:g6")).toBeNull();
    expect(await storage.get("yukumo:players:index")).toEqual([]);
    // The old node's destroyPlayer ran during cleanup (no orphan on the server)
    expect(nl.rest.destroyPlayer).toHaveBeenCalledWith("sess-nl", "g6");
  });

  it("a timed-out restore releases the player and the stale snapshot", async () => {
    const tiny = new MemoryStorage();
    const kumoWithShortTimeout = new YuKumo({
      nodes: [{ host: "h", port: 3, password: "p", name: "slow", type: "lavalink" }],
      userId: "bot",
      storageAdapter: tiny,
      send: () => undefined,
      resuming: { enabled: true, persistPlayers: true, restoreTimeoutMs: 25 },
    } as never);
    const node = kumoWithShortTimeout.getNode("slow")!;
    Object.defineProperty(node.ws, "state", { get: () => "connected", configurable: true });
    Object.defineProperty(node.ws, "sessionId", { get: () => "sess-slow", configurable: true });
    Object.defineProperty(node.ws, "resumed", { get: () => false, configurable: true });
    node.rest.sessionId = "sess-slow";
    // Never resolves — the restore must time out on its own
    node.rest.updatePlayer = vi.fn().mockImplementation(() => new Promise<never>(() => undefined));
    node.rest.destroyPlayer = vi.fn().mockResolvedValue(undefined);
    node.rest.getPlayer = vi.fn().mockResolvedValue(null);

    await tiny.set("yukumo:players:index", ["g7"]);
    await tiny.set("yukumo:player:g7", makeSnapshot("g7", { nodeId: "slow", encodedByNodeId: "slow" }));
    seedVoice(kumoWithShortTimeout, "g7");

    const restored = await kumoWithShortTimeout.restorePlayers();
    expect(restored).toBe(0);
    expect(kumoWithShortTimeout.getPlayer("g7")).toBeUndefined();
    expect(node.playerCount).toBe(0);
    expect(await tiny.get("yukumo:player:g7")).toBeNull();
  });

  it("a normal playback after a failed restore starts clean (no replay of stale snapshot)", async () => {
    const { kumo, nl } = makeKumo(storage);
    const snapshot = makeSnapshot("g8", { nodeId: "nl", encodedByNodeId: "nl" });
    await storage.set("yukumo:players:index", ["g8"]);
    await storage.set("yukumo:player:g8", snapshot);
    seedVoice(kumo, "g8");
    (nl.rest.updatePlayer as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("boom"));

    await kumo.restorePlayers();
    expect(kumo.getPlayer("g8")).toBeUndefined();

    // A fresh player for the same guild must not inherit the dead snapshot
    const player = await kumo.createPlayer({ guildId: "g8", voiceChannelId: "vc1" });
    expect(player.queue.size).toBe(0);
    expect(player.filters.getAll()).toHaveLength(0);
    expect(player.status).toBe("idle");
  });
});
