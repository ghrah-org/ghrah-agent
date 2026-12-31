// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
/** 个人助手语音识别（基于浏览器原生 Web Speech API，支持中英文切换与实时流式转写）。 */

import type { ObserverHost } from "@ghrah/observer-web/host";
import { h, onUnmounted, ref, type Ref } from "vue";
import { scopedStorageKey, userScopeId } from "./user-scope.ts";

export type VoiceLang = "zh-CN" | "en-US";

export interface SpeechResultItem {
  readonly transcript: string;
}

export interface SpeechResultEntry {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechResultItem | undefined;
}

export interface SpeechResultEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; readonly [index: number]: SpeechResultEntry | undefined };
}

export interface SpeechErrorEvent {
  readonly error: string;
}

export interface SpeechRecognizerLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognizerCtor = new () => SpeechRecognizerLike;

const VOICE_LANG_KEY = "ghrah.personal.voice-lang.v1";

export function resolveSpeechConstructor(scope: unknown = typeof window !== "undefined" ? window : null): SpeechRecognizerCtor | null {
  if (!scope || typeof scope !== "object") return null;
  const target = scope as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  if (typeof target.SpeechRecognition === "function") return target.SpeechRecognition as SpeechRecognizerCtor;
  if (typeof target.webkitSpeechRecognition === "function") return target.webkitSpeechRecognition as SpeechRecognizerCtor;
  return null;
}

export function speechErrorMessage(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问后重试。";
    case "audio-capture":
      return "未检测到可用麦克风设备，请检查系统音频输入设置。";
    case "no-speech":
      return "未检测到语音输入，请靠近麦克风说话。";
    case "network":
      return "语音识别服务连接失败，请检查网络连接或系统代理后重试。";
    case "language-not-supported":
      return "当前浏览器暂不支持该语音识别语种，可切换中/英文重试。";
    case "aborted":
      return "";
    default:
      return "语音识别未能启动，请检查麦克风权限后重试。";
  }
}

export function formatVoiceDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function joinSpeechText(prefix: string, spoken: string): string {
  const cleanSpoken = spoken.trim();
  if (!cleanSpoken) return prefix;
  if (!prefix) return cleanSpoken;
  const endsWithSpace = /\s$/.test(prefix);
  const needsSpace = !endsWithSpace && /[A-Za-z0-9]$/.test(prefix) && /^[A-Za-z0-9]/.test(cleanSpoken);
  return prefix + (needsSpace ? " " : "") + cleanSpoken;
}

function readVoiceLang(host: ObserverHost): VoiceLang {
  try {
    const raw = localStorage.getItem(scopedStorageKey(VOICE_LANG_KEY, userScopeId(host)));
    return raw === "en-US" ? "en-US" : "zh-CN";
  } catch {
    return "zh-CN";
  }
}

function writeVoiceLang(host: ObserverHost, lang: VoiceLang) {
  try {
    localStorage.setItem(scopedStorageKey(VOICE_LANG_KEY, userScopeId(host)), lang);
  } catch { /* 存储不可用时仅本次会话生效。 */ }
}

export function micIcon() {
  return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 1.85, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, [
    h("rect", { x: 9, y: 3, width: 6, height: 11, rx: 3 }),
    h("path", { d: "M5 10a7 7 0 0 0 14 0M12 17v4M9 21h6" }),
  ]);
}

function micStopIcon() {
  return h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" }, [
    h("rect", { x: 5, y: 5, width: 14, height: 14, rx: 3 }),
  ]);
}

export function usePersonalVoice(options: {
  host: ObserverHost;
  getText: () => string;
  setText: (next: string) => void;
  disabled: Ref<boolean>;
  scope?: unknown;
}) {
  const supported = ref(!!resolveSpeechConstructor(options.scope));
  const listening = ref(false);
  const lang = ref<VoiceLang>(readVoiceLang(options.host));
  const interim = ref("");
  const error = ref("");
  const elapsed = ref(0);
  let recognition: SpeechRecognizerLike | null = null;
  let baseText = "";
  let committed = "";
  let discarding = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  function stopTimer() {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  function applyDraft(liveInterim: string) {
    const merged = [committed, liveInterim].filter(Boolean).join(lang.value === "en-US" ? " " : "");
    options.setText(joinSpeechText(baseText, merged));
  }

  function cleanupSession(keepText: boolean) {
    stopTimer();
    const pendingInterim = interim.value;
    listening.value = false;
    interim.value = "";
    recognition = null;
    if (!keepText) {
      options.setText(baseText);
    } else if (pendingInterim) {
      committed = [committed, pendingInterim].filter(Boolean).join(lang.value === "en-US" ? " " : "");
      applyDraft("");
    }
  }

  function start() {
    if (options.disabled.value || listening.value) return;
    const Ctor = resolveSpeechConstructor(options.scope);
    if (!Ctor) {
      supported.value = false;
      error.value = "当前浏览器不支持原生语音识别。";
      return;
    }
    supported.value = true;
    error.value = "";
    discarding = false;
    baseText = options.getText();
    committed = "";
    interim.value = "";
    elapsed.value = 0;

    let instance: SpeechRecognizerLike;
    try {
      instance = new Ctor();
    } catch {
      error.value = "语音识别初始化失败，请稍后重试。";
      return;
    }
    instance.lang = lang.value;
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 1;

    instance.onstart = () => {
      if (recognition !== instance) return;
      listening.value = true;
      elapsed.value = 0;
      stopTimer();
      timer = setInterval(() => { elapsed.value += 1; }, 1000);
    };

    instance.onresult = (event: SpeechResultEvent) => {
      if (recognition !== instance || discarding) return;
      let nextFinal = "";
      let nextInterim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const entry = event.results[i];
        const part = entry?.[0]?.transcript ?? "";
        if (!part) continue;
        if (entry?.isFinal) nextFinal += part;
        else nextInterim += part;
      }
      if (nextFinal) {
        committed = [committed, nextFinal.trim()].filter(Boolean).join(lang.value === "en-US" ? " " : "");
      }
      interim.value = nextInterim.trim();
      applyDraft(interim.value);
    };

    instance.onerror = (event: SpeechErrorEvent) => {
      if (recognition !== instance) return;
      const msg = speechErrorMessage(event.error);
      if (msg) error.value = msg;
      if (event.error !== "no-speech") {
        cleanupSession(!discarding);
      }
    };

    instance.onend = () => {
      if (recognition !== instance) return;
      cleanupSession(!discarding);
    };

    recognition = instance;
    try {
      instance.start();
    } catch {
      recognition = null;
      error.value = "无法启动麦克风录音，请检查浏览器权限。";
    }
  }

  function stop() {
    if (!recognition) {
      cleanupSession(true);
      return;
    }
    discarding = false;
    const current = recognition;
    try {
      current.stop();
    } catch {
      cleanupSession(true);
    }
  }

  function cancel() {
    discarding = true;
    const current = recognition;
    if (!current) {
      cleanupSession(false);
      return;
    }
    try {
      current.abort();
    } catch {
      /* 忽略中止异常。 */
    }
    cleanupSession(false);
  }

  function toggle() {
    if (listening.value) stop();
    else start();
  }

  function toggleLang() {
    const next: VoiceLang = lang.value === "zh-CN" ? "en-US" : "zh-CN";
    lang.value = next;
    writeVoiceLang(options.host, next);
    if (listening.value) {
      stop();
      setTimeout(() => { start(); }, 120);
    }
  }

  onUnmounted(() => {
    if (recognition) {
      discarding = false;
      try { recognition.abort(); } catch { /* ignore */ }
      recognition = null;
    }
    stopTimer();
  });

  function statusBar() {
    if (!listening.value && !error.value) return null;
    if (listening.value) {
      return h("div", { class: "pc-voice-bar", role: "status", "aria-live": "polite" }, [
        h("span", { class: "pc-voice-waves", "aria-hidden": "true" }, [h("i"), h("i"), h("i")]),
        h("span", { class: "pc-voice-label" }, `正在聆听 · ${formatVoiceDuration(elapsed.value)}`),
        interim.value && h("span", { class: "pc-voice-interim", title: interim.value }, interim.value),
        h("div", { class: "pc-voice-bar-actions" }, [
          h("button", {
            type: "button", class: "pc-voice-lang", title: "切换识别语言",
            onClick: toggleLang,
          }, lang.value === "zh-CN" ? "中文" : "EN"),
          h("button", { type: "button", class: "pc-voice-done", onClick: stop }, "完成"),
          h("button", { type: "button", class: "pc-voice-cancel", onClick: cancel }, "取消"),
        ]),
      ]);
    }
    return h("div", { class: "pc-voice-error", role: "alert" }, [
      h("span", error.value),
      h("button", { type: "button", "aria-label": "关闭语音提示", onClick: () => { error.value = ""; } }, "×"),
    ]);
  }

  function button(disabled: boolean) {
    const isOff = disabled || !supported.value;
    const title = !supported.value
      ? "当前浏览器不支持原生语音识别"
      : listening.value
        ? "点击结束语音识别"
        : `语音输入（${lang.value === "zh-CN" ? "中文" : "English"}）`;
    return h("button", {
      type: "button",
      class: ["pc-voice-btn", listening.value && "is-listening"],
      disabled: isOff,
      "aria-label": listening.value ? "停止语音识别" : "语音输入",
      "aria-pressed": listening.value,
      title,
      onClick: toggle,
    }, listening.value ? micStopIcon() : micIcon());
  }

  return { supported, listening, lang, interim, error, elapsed, start, stop, cancel, toggle, toggleLang, statusBar, button };
}
