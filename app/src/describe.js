// The questions for the picture model, and what is kept of its answers.
import { words } from "./text.js";

export const question = (title, part) => part
  ? `This is a small part of a slide, where something was just added or marked. In one short sentence of at most 15 words,
say what is drawn or marked here and any words it points at.`
  : `Describe the picture on this slide for a blind person, in one sentence of at most 25 words. Say what is drawn, its colours, its shape and where it is. Do not guess what it is for. Do not mention the title${title ? ` ("${title}")` : ""}.`;

// The listener can't check a guess, so sentences with one are left out.
const GUESS = /\b(likely|probably|possibly|perhaps|maybe|might be|may be|appears? to|seems?|looks? like|resembl\w+|suggest\w*|indicat\w+)\b/i;
const EMPTY = /(new|added) (element|item|object|section|image)|has been added|background is|is in the cent(er|re)/i;

/** Up to `limit` words of whole sentences, without repeats, filler or the usual openings. */
export function tidy(text, limit = 34) {
  text = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/\*/g, "").replace(/\s+/g, " ").trim()
    .replace(/^(The|This) (image|slide|picture)( on this slide)? (shows|displays|features|contains|is|depicts) /, "").replace(/^It(?: is|'s) (?=an? )/, "");
  const kept = [], seen = new Set();
  let used = 0;
  // nothing on a flat shared screen proves that something is "3D", and the model says it a lot
  text = text.replace(/\b3D (?:model|view|rendering|image|surface plot)s? of (?:an? |the )?/gi, "").replace(/\b3D /g, "").replace(/\b([Aa]) (?=[aeiou])/g, "$1n ");
  if (!/[.!?]$/.test(text) && text.includes(", ")) text = `${text.slice(0, text.lastIndexOf(", "))}.`;        // it ran out of room mid-sentence
  // a guess at the end of a sentence can go without losing the rest of it
  text = text.replace(/, (?:which |and )?(?:likely|possibly|probably|perhaps|suggesting|indicating|resembling|appearing to)\b[^.!?]*(?=[.!?]|$)/gi, "");
  for (let s of text.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?](?=\s|$)/g) ?? [text]) {
    s = s.trim();
    const mine = [...new Set(words(s))], n = s.split(" ").length;
    if (EMPTY.test(s) || GUESS.test(s) || !mine.some((w) => /^\p{L}+$/u.test(w)) || (kept.length && mine.filter((w) => seen.has(w)).length >= 0.75 * mine.length)) continue;
    if (kept.length && used + n > limit) break;
    kept.push(s[0].toUpperCase() + s.slice(1));
    mine.forEach((w) => seen.add(w));
    used += n;
  }
  return kept.join(" ");
}
