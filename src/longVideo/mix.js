// Keep the user's listening level separate from the temporary level of the video element.
export function createMix(video) {
  let master = video.volume;
  let applied = null;
  function readMaster() {
    if (applied === null || Math.abs(video.volume - applied) > 0.00001) {
      master = video.volume;
      applied = null;
    }
  }
  function restore() {
    readMaster();
    if (applied !== null) video.volume = master;
    applied = null;
  }
  function update(track, playing, voice, original) {
    readMaster();
    if (!track) { restore(); return; }
    track.muted = video.muted;
    track.volume = master * voice;
    if (!playing || video.muted || voice === 0 || original === 1) { restore(); return; }
    const target = master * original;
    if (video.volume !== target) video.volume = target;
    applied = video.volume;
  }
  return { update, restore };
}
