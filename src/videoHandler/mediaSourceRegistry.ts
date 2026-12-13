import debug from "../utils/debug";

/**
 * Single owner of every `MediaElementAudioSourceNode` on the page.
 *
 * Two constraints make a registry necessary rather than convenient:
 *
 *  1. `createMediaElementSource()` may be called at most once per media element
 *     for the lifetime of the document. A second call throws, so two features
 *     that both want to observe the audio cannot each make their own node.
 *
 *  2. Creating the node *detaches the element from the speakers*. From that
 *     moment the only thing keeping the video audible is some path through the
 *     graph to `destination`. Leaving that responsibility to a consumer means
 *     the video goes silent as soon as that consumer tears down — which is
 *     exactly what happened when smart ducking owned the node and bridged its
 *     analyser to the destination.
 *
 * So the registry creates the node once and immediately wires an unconditional
 * unity-gain passthrough to the destination. Consumers attach their own taps as
 * extra edges and must never disconnect the source node itself; they only ever
 * disconnect the edges they created.
 *
 * Element volume still applies upstream of the source node, so volume and
 * ducking logic keep working untouched.
 */

type MediaSourceEntry = {
  audioContext: AudioContext;
  source: MediaElementAudioSourceNode;
  passthrough: GainNode;
  consumers: Set<string>;
};

const registry = new WeakMap<HTMLMediaElement, MediaSourceEntry>();

/** Elements whose node creation already failed; retrying just throws again. */
const failed = new WeakSet<HTMLMediaElement>();

/**
 * Returns the shared source node for `media`, creating it on first use.
 *
 * `consumer` is a stable name ("smart-ducking", "lingua-tap") used only for
 * bookkeeping and diagnostics.
 */
export function acquireMediaSource(
  audioContext: AudioContext,
  media: HTMLMediaElement,
  consumer: string,
): MediaElementAudioSourceNode | undefined {
  const existing = registry.get(media);

  if (existing) {
    // A different AudioContext cannot adopt a node from another one, and the
    // element can never be re-sourced. Refuse instead of throwing.
    if (existing.audioContext !== audioContext) {
      debug.warn("[mediaSourceRegistry] context mismatch", { consumer });
      return undefined;
    }

    existing.consumers.add(consumer);
    return existing.source;
  }

  if (failed.has(media)) return undefined;

  try {
    const source = audioContext.createMediaElementSource(media);
    const passthrough = audioContext.createGain();
    passthrough.gain.value = 1;

    source.connect(passthrough);
    passthrough.connect(audioContext.destination);

    registry.set(media, {
      audioContext,
      source,
      passthrough,
      consumers: new Set([consumer]),
    });

    debug.log("[mediaSourceRegistry] created shared media source", { consumer });
    return source;
  } catch (err) {
    failed.add(media);
    debug.log("[mediaSourceRegistry] failed to create media source", err);
    return undefined;
  }
}

/**
 * Drops a consumer's claim. The node and its passthrough deliberately stay
 * alive: it can never be recreated, and tearing it down would mute the video.
 * Garbage collection reclaims everything once the element itself is gone.
 */
export function releaseMediaSource(
  media: HTMLMediaElement,
  consumer: string,
): void {
  registry.get(media)?.consumers.delete(consumer);
}

/** True when the element's audio already runs through the shared graph. */
export function hasSharedMediaSource(media: HTMLMediaElement): boolean {
  return registry.has(media);
}

export function getSharedMediaSource(
  media: HTMLMediaElement,
): MediaElementAudioSourceNode | undefined {
  return registry.get(media)?.source;
}

/**
 * The one AudioContext every consumer must share.
 *
 * A source node belongs to the context that created it, and an element can only
 * ever be sourced once. So if two features each spin up their own context, the
 * second one is permanently locked out of the audio. Whoever creates a context
 * first publishes it here, and everyone else adopts it.
 */
let sharedAudioContext: AudioContext | undefined;

export function setSharedAudioContext(context: AudioContext): void {
  sharedAudioContext ??= context;
}

export function getSharedAudioContext(): AudioContext | undefined {
  return sharedAudioContext;
}
