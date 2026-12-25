"use client";
/**
 * One audio engine for the whole site. The <audio> element lives outside React, so playback
 * survives moving between pages, and the Media Session API puts the book on the lock screen,
 * in the notification shade and on headphone buttons: listening goes on after leaving the site.
 */
import { useSyncExternalStore } from "react";
import type { LibraryItem } from "./data";
import { asset } from "./asset";
import { listenProgress } from "./progress";

export type Track = Pick<LibraryItem, "slug" | "title" | "author" | "reader" | "tone" | "chapters">;
export type PlayerState = {
  item: Track | null; ch: number; time: number; dur: number;
  playing: boolean; loading: boolean; error: boolean; speed: number;
};

export const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];
const SPEED_KEY = "khas:speed";
const IDLE: PlayerState = { item: null, ch: 0, time: 0, dur: 0, playing: false, loading: false, error: false, speed: 1 };

let state = IDLE;
const listeners = new Set<() => void>();
const set = (patch: Partial<PlayerState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };

let audio: HTMLAudioElement | null = null;
let resumeAt = 0;
let lastSave = 0;
let lastPos = 0;

const chapters = () => state.item?.chapters ?? [];

function save(force = false) {
  const a = audio, it = state.item;
  if (!a || !it) return;
  const now = Date.now();
  if (!force && now - lastSave < 4000) return;
  lastSave = now;
  listenProgress.set(it.slug, { chapter: state.ch, time: Math.floor(a.currentTime) });
}

const ms = () => (typeof navigator !== "undefined" && "mediaSession" in navigator ? navigator.mediaSession : null);

function positionState(force = false) {
  const m = ms(), a = audio;
  if (!m || !a || !m.setPositionState || !Number.isFinite(a.duration) || a.duration <= 0) return;
  const now = Date.now();
  if (!force && now - lastPos < 1000) return;
  lastPos = now;
  try { m.setPositionState({ duration: a.duration, playbackRate: a.playbackRate, position: Math.min(a.currentTime, a.duration) }); } catch {}
}

/* lock-screen artwork: the typographic cover drawn on a canvas, so no image files are needed */
const TONES: Record<Track["tone"], [string, string]> = {
  blue: ["#4d6c7d", "#eef3f5"], ink: ["#14232c", "#eef3f5"], paper: ["#f5f7f8", "#14232c"], gold: ["#c9d6dd", "#14232c"],
};
const artCache = new Map<string, string>();
function artwork(it: Track): string | null {
  if (artCache.has(it.slug)) return artCache.get(it.slug)!;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 512;
    const g = c.getContext("2d")!;
    const [bg, fg] = TONES[it.tone] ?? TONES.ink;
    g.fillStyle = bg; g.fillRect(0, 0, 512, 512);
    const css = getComputedStyle(document.documentElement);
    const display = css.getPropertyValue("--font-oswald").trim() || "Arial Narrow, sans-serif";
    const sans = css.getPropertyValue("--font-montserrat").trim() || "Arial, sans-serif";
    g.fillStyle = fg; g.textBaseline = "top";
    g.font = `600 54px ${display}`;
    const words = it.title.toUpperCase().split(/\s+/);
    const lines: string[] = [];
    for (const w of words) {
      const last = lines[lines.length - 1];
      if (last && g.measureText(`${last} ${w}`).width < 400) lines[lines.length - 1] = `${last} ${w}`;
      else lines.push(w);
    }
    lines.slice(0, 5).forEach((l, i) => g.fillText(l, 56, 64 + i * 62));
    const y = 64 + Math.min(lines.length, 5) * 62 + 22;
    g.globalAlpha = 0.6; g.fillRect(56, y, 110, 3); g.globalAlpha = 0.85;
    g.font = `500 26px ${sans}`; g.fillText(it.author, 56, y + 24);
    g.globalAlpha = 0.7; g.font = `600 22px ${display}`;
    g.fillText("K H A S   B O O K", 56, 440);
    const url = c.toDataURL("image/png");
    artCache.set(it.slug, url);
    return url;
  } catch { return null; }
}

function metadata() {
  const m = ms(), it = state.item;
  if (!m || !it || typeof MediaMetadata === "undefined") return;
  const art = artwork(it);
  m.metadata = new MediaMetadata({
    title: chapters()[state.ch]?.title ?? it.title,
    artist: it.author,
    album: it.title,
    artwork: art ? [{ src: art, sizes: "512x512", type: "image/png" }] : [],
  });
}

function engine(): HTMLAudioElement {
  if (audio) return audio;
  const a = new Audio();
  a.preload = "metadata";
  audio = a;

  const s = Number(localStorage.getItem(SPEED_KEY));
  if (SPEEDS.includes(s)) state = { ...state, speed: s };

  a.addEventListener("loadedmetadata", () => {
    if (resumeAt > 0 && resumeAt < a.duration - 2) a.currentTime = resumeAt;
    resumeAt = 0;
    a.playbackRate = state.speed;
    set({ dur: a.duration || chapters()[state.ch]?.duration || 0 });
    positionState(true);
  });
  a.addEventListener("timeupdate", () => { set({ time: a.currentTime }); save(); positionState(); });
  a.addEventListener("play", () => { set({ playing: true, error: false }); const m = ms(); if (m) m.playbackState = "playing"; });
  a.addEventListener("playing", () => set({ loading: false }));
  a.addEventListener("waiting", () => set({ loading: true }));
  a.addEventListener("pause", () => { set({ playing: false }); save(true); const m = ms(); if (m) m.playbackState = "paused"; });
  a.addEventListener("ratechange", () => positionState(true));
  a.addEventListener("ended", () => {
    if (state.ch < chapters().length - 1) openChapter(state.ch + 1, true);
    else { set({ playing: false, time: 0 }); if (state.item) listenProgress.set(state.item.slug, { chapter: 0, time: 0 }); }
  });
  a.addEventListener("error", () => { if (a.getAttribute("src")) set({ error: true, playing: false, loading: false }); });

  const m = ms();
  if (m) {
    const h: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => { void a.play(); }],
      ["pause", () => a.pause()],
      ["stop", () => stop()],
      ["seekbackward", (d) => seek(a.currentTime - (d.seekOffset || 15))],
      ["seekforward", (d) => seek(a.currentTime + (d.seekOffset || 15))],
      ["seekto", (d) => { if (d.seekTime != null) seek(d.seekTime); }],
      ["previoustrack", () => openChapter(state.ch - 1, !a.paused)],
      ["nexttrack", () => openChapter(state.ch + 1, !a.paused)],
    ];
    for (const [k, fn] of h) { try { m.setActionHandler(k, fn); } catch {} }
  }
  return a;
}

function start(a: HTMLAudioElement) {
  // play() must be called inside the tap itself, or iPhone Safari refuses it
  a.play().catch((e: Error) => { if (e.name !== "AbortError") set({ error: true, playing: false }); });
}

/** Put a book in the player. Restores the saved chapter and second unless told otherwise. */
export function load(it: Track, opts: { play?: boolean; ch?: number; time?: number } = {}) {
  const a = engine();
  const list = it.chapters ?? [];
  if (!list.length) return;
  const saved = listenProgress.get(it.slug);
  const ch = Math.min(Math.max(0, opts.ch ?? (saved && saved.chapter < list.length ? saved.chapter : 0)), list.length - 1);
  const time = opts.time ?? (saved && saved.chapter === ch ? saved.time : 0);
  if (state.item && state.item.slug !== it.slug) save(true);
  resumeAt = time;
  set({ item: it, ch, time, dur: list[ch].duration, error: false, loading: !!opts.play, playing: false });
  a.src = asset(list[ch].file);
  a.playbackRate = state.speed;
  metadata();
  if (opts.play) start(a);
}

/** Make sure this book is in the player without starting it (when its page opens and nothing else plays). */
export function prepare(it: Track) {
  if (state.item?.slug === it.slug) return;
  if (state.item && state.playing) return;
  load(it);
}

export function toggle(it?: Track) {
  if (it && state.item?.slug !== it.slug) return load(it, { play: true });
  const a = audio;
  if (!a || !state.item) return it && load(it, { play: true });
  if (a.paused) { set({ error: false }); start(a); } else a.pause();
}

export function seek(t: number) {
  const a = audio;
  if (!a || !state.item) return;
  const max = Number.isFinite(a.duration) ? a.duration : state.dur;
  const v = Math.min(Math.max(0, t), max || 0);
  if (a.readyState >= 1) a.currentTime = v; else resumeAt = v;
  set({ time: v });
  save(true);
  positionState(true);
}
export const skip = (d: number) => seek((audio?.currentTime ?? state.time) + d);

export function openChapter(i: number, play = state.playing) {
  const it = state.item;
  if (!it || i < 0 || i >= chapters().length) return;
  listenProgress.set(it.slug, { chapter: i, time: 0 });
  load(it, { ch: i, time: 0, play });
}

export function cycleSpeed() {
  const s = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length];
  try { localStorage.setItem(SPEED_KEY, String(s)); } catch {}
  if (audio) audio.playbackRate = s;
  set({ speed: s });
}

export function stop() {
  const a = audio;
  if (!a) return;
  save(true);
  a.pause();
  a.removeAttribute("src");
  a.load();
  const m = ms();
  if (m) { m.metadata = null; m.playbackState = "none"; }
  set({ ...IDLE, speed: state.speed });
}

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export const usePlayer = () => useSyncExternalStore(subscribe, () => state, () => IDLE);
