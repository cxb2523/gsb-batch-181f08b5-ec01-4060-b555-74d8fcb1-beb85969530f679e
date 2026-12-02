import Player from "@/audio/play";
import { SampleTrack } from "@/audio/track";
import { defineStore } from "pinia";
import { computed, reactive, ref } from "vue";

class Audio {
  private _context?: AudioContext;
  private _gainNode?: GainNode;

  // Browsers require an audio context to start or resume after a
  // user event. For more information, visit https://goo.gl/7K7WLu.
  context(): AudioContext {
    if (this._context === undefined) {
      this._context = new AudioContext();
    }
    return this._context;
  }

  gainNode(): GainNode {
    if (this._gainNode === undefined) {
      this._gainNode = this.context().createGain();
    }
    return this._gainNode;
  }

  /** Detach the gain node from the destination until playback restarts. */
  disconnectOutput(): void {
    if (this._gainNode !== undefined) {
      this._gainNode.disconnect();
    }
  }
}

export const useSongStore = defineStore("song", () => {
  const audio = new Audio();
  const alert = reactive({ message: "", type: "error" });
  const player = ref(new Player(16, 1 / 16, 0.075, 120.0, 0.025));
  const tempo = ref(120);
  const tracks = reactive([
    new SampleTrack("Kick", "data/kick.wav", player.value.length),
    new SampleTrack("Snare", "data/snare.wav", player.value.length),
    new SampleTrack("Mid-Tom", "data/tom.wav", player.value.length),
    new SampleTrack("Hi-Hat", "data/hi_hat.wav", player.value.length),
  ]);
  const volume = ref(100.0);
  /** Whether every track's sample has decoded and playback is possible. */
  const samplesReady = ref(false);
  /**
   * Playback requested before the samples finished decoding. Once loading
   * completes the store starts playing automatically when this is set.
   */
  const playRequested = ref(false);
  const isPlaying = computed(() => player.value.loop || playRequested.value);

  function resetAlert(): void {
    alert.message = "";
  }

  async function loadSamples(): Promise<void> {
    await Promise.all(tracks.map((track) => track.loadSample(audio.context())));
    samplesReady.value = true;
    // The user may have pressed play while the samples were still decoding.
    if (playRequested.value) {
      playRequested.value = false;
      startPlaying();
    }
  }

  function setTempo(value: number): void {
    tempo.value = value;
    player.value.tempo = value;
  }

  function setVolume(value: number): void {
    volume.value = value;
    audio.gainNode().gain.value = value / 100.0;
  }

  function playNote(trackName: string): void {
    const context = audio.context();
    context.resume();
    audio.gainNode().connect(context.destination);

    const track = tracks.filter((track) => track.name == trackName)[0];
    track.note(audio.context(), audio.gainNode(), 0.0);
  }

  function toggleNoteActive(trackName: string, noteIndex: number): void {
    const track = tracks.filter((track) => track.name == trackName)[0];
    track.notes[noteIndex].active = !track.notes[noteIndex].active;
  }

  function startPlaying(): void {
    if (!samplesReady.value) {
      // Remember the intent; loadSamples starts playback once decoding ends.
      playRequested.value = true;
      return;
    }

    const context = audio.context();
    context.resume();
    const gainNode = audio.gainNode();
    // Re-establish the audio graph on every start so a stop/disconnect cycle
    // never leaves playback routed into a detached node.
    gainNode.connect(context.destination);
    player.value.start(context, gainNode, tracks);
  }

  function stopPlaying(): void {
    // Remove the scheduler and invalidate any in-flight callbacks first...
    player.value.stop();
    // ...then release every source scheduled ahead of the playhead so no
    // sound survives the pause, and detach the graph until the next start.
    tracks.forEach((track) => track.stop?.());
    audio.disconnectOutput();
  }

  function togglePlaying(): void {
    if (!isPlaying.value && tempo.value <= 0) {
      alert.message = "Tempo must be a postive number";
      alert.type = "error";
      return;
    }

    if (isPlaying.value) {
      playRequested.value = false;
      stopPlaying();
    } else {
      startPlaying();
    }
  }

  return {
    alert,
    audio,
    isPlaying,
    loadSamples,
    playNote,
    playRequested,
    player,
    resetAlert,
    samplesReady,
    setTempo,
    setVolume,
    tempo,
    toggleNoteActive,
    togglePlaying,
    tracks,
    volume,
  };
});
