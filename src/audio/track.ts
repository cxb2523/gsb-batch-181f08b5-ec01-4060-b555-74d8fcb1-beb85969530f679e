import Note from "@/audio/note";
import { getSample } from "@/audio/util";

export interface Track {
  name: string;
  notes: Array<Note>;
  play(
    context: AudioContext,
    destination: AudioNode,
    index: number,
    time: number
  ): void;
  /**
   * Cancel every source the track has scheduled that has not finished yet.
   * Optional so lightweight test tracks do not need to implement it.
   */
  stop?(): void;
}

export class SampleTrack implements Track {
  buffer: AudioBuffer | null;

  filePath: string;

  name: string;

  notes: Array<Note>;

  /** Whether the audio sample has finished decoding and can be scheduled. */
  ready: boolean;

  step: number;

  /** Sources belonging to the current scheduling run. */
  private sources: Set<AudioBufferSourceNode>;

  constructor(name: string, filePath: string, length: number) {
    this.buffer = null;
    this.filePath = filePath;
    this.name = name;
    this.notes = Array.from({ length }, (_, index) => ({
      active: false,
      index,
    }));
    this.ready = false;
    this.step = length;
    this.sources = new Set();
  }

  async loadSample(context: AudioContext): Promise<void> {
    this.buffer = await getSample(context, this.filePath);
    this.ready = true;
  }

  note(context: AudioContext, destination: AudioNode, time: number): void {
    if (this.buffer === null) {
      return;
    }
    const source = context.createBufferSource();
    source.buffer = this.buffer;
    source.connect(destination);
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
    };
    source.start(time);
  }

  play(
    context: AudioContext,
    destination: AudioNode,
    index: number,
    time: number
  ): void {
    if (this.notes[index].active) {
      this.note(context, destination, time);
    }
  }

  /**
   * Stop and disconnect all scheduled sources, including ones that were
   * scheduled ahead of the playhead and have not produced sound yet.
   */
  stop(): void {
    this.sources.forEach((source) => {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // The source may already have ended on its own; nothing to cancel.
      }
      source.disconnect();
    });
    this.sources.clear();
  }
}
