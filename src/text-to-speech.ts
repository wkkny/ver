import { ENGLISH, HINGLISH, isLatin, LANGUAGES, languageOfScript, toCode } from "./languages.ts";
import { SarvamError, type SarvamRequest } from "./sarvam.ts";

/** Audio in the form Discord needs for a voice message. */
export type VoiceNote = { audio: Buffer; seconds: number; waveform: string };
/** `language` is a tag from languages.ts. */
export type Speak = (text: string, language?: string) => Promise<VoiceNote>;

const MAX_CHARACTERS = 2_400; // Bulbul takes 2,500.

/** Rewrites a reply so it sounds right when read out: no symbols, links or code. */
export function toSpokenText(text: string): string {
  const spoken = text
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s*(?:[-*•]|-#|#{1,6}|>)\s+/gm, "")
    .replace(/[*_~`|]+/g, (marks) => (marks === "_" ? " " : ""))
    .replace(/#(?=\d)/g, "")
    .replace(/\p{Extended_Pictographic}|[\u200D\uFE0F]/gu, "")
    .split("\n").map((line) => line.trim()).filter(Boolean)
    // A pause between list items.
    .map((line) => (/[.!?।:,;]$/.test(line) ? line : `${line}.`)).join("\n")
    .replace(/[ \t]{2,}/g, " ");
  if (spoken.length <= MAX_CHARACTERS) return spoken;
  const start = spoken.slice(0, MAX_CHARACTERS);
  const end = Math.max(...[...start.matchAll(/[.!?।](?=\s)/g)].map((match) => match.index), -1);
  return end > 0 ? start.slice(0, end + 1) : start;
}

/** Turns text into a voice message with Bulbul. `toScript` rewrites Latin letters in a language's own script, which Bulbul reads better. */
export function createSpeaker(request: SarvamRequest, toScript: (text: string, code: string) => Promise<string>): Speak {
  return async (text, language = ENGLISH) => {
    let spoken = toSpokenText(text);
    if (!/[\p{L}\p{N}]/u.test(spoken)) throw new SarvamError("Nothing to say");
    // The script decides, in case the text is in another language than usual. Hindi and Marathi share one.
    const byScript = languageOfScript(spoken);
    const code = byScript && LANGUAGES[byScript]!.script !== LANGUAGES[toCode(language)]!.script ? byScript : toCode(language);
    // Bulbul reads Hinglish well as it is.
    if (!byScript && isLatin(language) && language !== ENGLISH && language !== HINGLISH) spoken = (await toScript(spoken, code)).slice(0, 2_500);
    const result = await request("/text-to-speech", {
      model: "bulbul:v4-flash", text: spoken, language_code: code, speaker: LANGUAGES[code]!.voice, enable_preprocessing: true,
      output_audio_codec: "opus", speech_sample_rate: "48000", // The only format Discord plays as a voice message.
    }, { timeoutMs: 60_000 });
    if (!result?.audios?.[0]) throw new SarvamError("No audio");
    const audio = Buffer.from(result.audios[0], "base64");
    return { audio, ...measure(audio) };
  };
}

const OPUS_RATE = 48_000;
const WAVEFORM_POINTS = 256;

/** Reads the length of an Ogg Opus file, and draws its waveform. Louder sound needs bigger packets, so nothing has to be decoded. */
export function measure(audio: Buffer): { seconds: number; waveform: string } {
  const packets: number[] = [];
  let size = 0;
  let samples = 0;
  for (let at = 0; at + 27 <= audio.length && audio.toString("latin1", at, at + 4) === "OggS";) {
    const segments = audio.subarray(at + 27, at + 27 + audio[at + 26]!);
    const position = audio.readBigInt64LE(at + 6);
    if (position > 0n) samples = Number(position);
    for (const length of segments) {
      size += length;
      if (length === 255) continue; // The packet goes on in the next segment.
      packets.push(size);
      size = 0;
    }
    at += 27 + segments.length + segments.reduce((sum, length) => sum + length, 0);
  }
  const sound = packets.slice(2); // The first two packets describe the file.
  if (!sound.length || !samples) throw new SarvamError("Unreadable audio");
  const points = Math.min(WAVEFORM_POINTS, sound.length);
  const levels = Array.from({ length: points }, (_, i) => {
    const part = sound.slice(Math.floor((i * sound.length) / points), Math.floor(((i + 1) * sound.length) / points));
    return part.reduce((sum, value) => sum + value, 0) / part.length;
  });
  const [low, high] = [Math.min(...levels), Math.max(...levels)];
  return {
    seconds: Math.max(0.1, samples / OPUS_RATE),
    waveform: Buffer.from(levels.map((level) => Math.round((255 * (level - low)) / (high - low || 1)))).toString("base64"),
  };
}
