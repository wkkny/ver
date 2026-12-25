import { SarvamError, type SarvamRequest } from "./sarvam.ts";

/** Audio in the form Discord needs for a voice message. */
export type VoiceNote = { audio: Buffer; seconds: number; waveform: string };
export type Speak = (text: string) => Promise<VoiceNote>;

type Voice = { language: string; speaker: string };

// One friendly voice for English, Hindi and the mix of both, and a similar one for every other language Bulbul speaks.
const DEFAULT_VOICE: Voice = { language: "en-IN", speaker: "simran_enhi_companion" };
const VOICES: Record<string, Voice> = {
  Devanagari: { language: "hi-IN", speaker: "simran_enhi_companion" },
  Bengali: { language: "bn-IN", speaker: "roopa_bn_conversational" },
  Gujarati: { language: "gu-IN", speaker: "pooja_gu_conversational" },
  Kannada: { language: "kn-IN", speaker: "chaitra_kn_conversation" },
  Malayalam: { language: "ml-IN", speaker: "anagha_ml_companion" },
  Oriya: { language: "od-IN", speaker: "rashmita_or_companion" },
  Gurmukhi: { language: "pa-IN", speaker: "harpreet_pa_narration" },
  Tamil: { language: "ta-IN", speaker: "nila_ta_customer" },
  Telugu: { language: "te-IN", speaker: "sravani_te_companion" },
};

/** Picks the voice by the script of the text. English words are common in every language, so any other script wins. */
function pickVoice(text: string): Voice {
  const count = (script: string) => text.match(new RegExp(`\\p{Script=${script}}`, "gu"))?.length ?? 0;
  const [script, letters] = Object.keys(VOICES).map((name) => [name, count(name)] as const).sort((a, b) => b[1] - a[1])[0]!;
  return letters ? VOICES[script]! : DEFAULT_VOICE;
}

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

/** Turns text into a voice message with Bulbul. */
export function createSpeaker(request: SarvamRequest): Speak {
  return async (text) => {
    const spoken = toSpokenText(text);
    if (!/[\p{L}\p{N}]/u.test(spoken)) throw new SarvamError("Nothing to say");
    const { language, speaker } = pickVoice(spoken);
    const result = await request("/text-to-speech", {
      model: "bulbul:v4-flash", text: spoken, language_code: language, speaker, enable_preprocessing: true,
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
