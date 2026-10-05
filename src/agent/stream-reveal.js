// Keep roughly 60 ms of text in reserve to soften network bursts. Reveal only
// whole graphemes so emoji and combining marks are never split between frames.
const graphemes = new Intl.Segmenter(undefined, { granularity:'grapheme' });
export function revealEnd(text, shown, elapsed){
  if(shown >= text.length) return text.length;
  const target = shown + Math.max(1, Math.ceil((text.length - shown) * (1 - Math.exp(-Math.max(0, elapsed) / 60))));
  for(const part of graphemes.segment(text.slice(shown))){
    const end = shown + part.index + part.segment.length;
    if(end >= target) return end;
  }
  return text.length;
}
