import { t, tr } from "./i18n";
import * as api from "./api";
import { getSettings } from "./settings";

let audio: AudioContext | null = null;

/** Webviews only allow sound after the user has touched the page. */
export function unlockSound() {
  audio ??= new AudioContext();
  if (audio.state === "suspended") audio.resume().catch(console.error);
}

/** Two soft bell notes: rising when an answer is needed, falling when done. */
export function chime(rising: boolean) {
  const { sound, volume: loudness } = getSettings();
  if (!audio || !sound || loudness === 0) return;
  const notes = rising ? [659.25, 987.77] : [880, 659.25];
  notes.forEach((frequency, i) => {
    if (!audio) return;
    const start = audio.currentTime + i * 0.13;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime((0.2 * loudness) / 100, start + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.7);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.75);
  });
}

export type Notice = "waiting" | "done" | "failed";

const TEXT: Record<Notice, string> = {
  waiting: tr("Yanıtını bekliyor"),
  done: tr("İşini bitirdi"),
  failed: tr("Hata verip durdu"),
};

const WANTED = { waiting: "notifyWaiting", done: "notifyDone", failed: "notifyFailed" } as const;

export async function notify(chat: string, title: string, notice: Notice) {
  if (!getSettings()[WANTED[notice]]) return;
  chime(notice === "waiting");
  await api.notify(chat, title, t(TEXT[notice]));
}
