"use client";

import { useEffect, useRef, useState } from "react";
import {
  Room,
  RoomEvent,
  Track,
  ParticipantKind,
  createLocalAudioTrack,
  type LocalAudioTrack,
} from "livekit-client";
import practices from "../../../knowledge-base/practices.json";

type Join = {
  session_id: string;
  room_token: string;
  server_url: string;
  expires_at: string;
  limits: { reconnect_grace_seconds: number };
};
type Line = { id: string; role: string; text: string; citations?: string[] };
type Packet = {
  contract_version: string;
  session_id: string;
  packet_sequence: number;
  type: string;
  text?: string;
  turn_id?: string;
  reason?: string;
  reply?: {
    response_text: string;
    evidence: { document_id: string; version: string; section_id: string }[];
  };
};

async function request(path: string, body: unknown): Promise<Join> {
  const response = await fetch(`/api/voice/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? "Demo capacity reached. Please try again shortly."
        : "Voice service unavailable. Check the local API, LiveKit and voice worker, then retry.",
    );
  return response.json() as Promise<Join>;
}

export function VoiceDemo() {
  const [enabled, setEnabled] = useState(false);
  const [surgery, setSurgery] = useState("clinic_001");
  const [consent, setConsent] = useState(false);
  const [recoveryConsent, setRecoveryConsent] = useState(false);
  const [status, setStatus] = useState("Checking voice configuration…");
  const [active, setActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [partial, setPartial] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const current = useRef<{
    room: Room;
    mic?: LocalAudioTrack;
    join?: Join;
    proof: string;
    id: string;
    timers: ReturnType<typeof setTimeout>[];
    audio: HTMLMediaElement[];
    closed: boolean;
  } | null>(null);

  function cleanup(notify: boolean) {
    const call = current.current;
    if (!call) return;
    call.closed = true;
    current.current = null;
    for (const timer of call.timers) clearTimeout(timer);
    call.mic?.stop();
    for (const el of call.audio) {
      el.pause();
      el.remove();
    }
    void call.room.disconnect();
    if (notify)
      void fetch(`/api/voice/sessions/${call.id}/end`, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contract_version: "0.5.0",
          resume_token: call.proof,
          event_id: crypto.randomUUID(),
        }),
      }).catch(() => {});
  }

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/voice/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { enabled?: boolean }) => {
        if (!cancelled) {
          setEnabled(data.enabled === true);
          setStatus(
            data.enabled
              ? "Ready to connect. Use fictional information only."
              : "Voice is disabled. Complete the local speech setup first.",
          );
        }
      })
      .catch(() => {
        if (!cancelled) setStatus("Cannot reach the voice API.");
      });
    const unload = () => cleanup(true);
    window.addEventListener("pagehide", unload);
    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", unload);
      cleanup(true);
    };
  }, []);

  async function start() {
    if (current.current || !consent) return;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const proof = btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const call = {
      room: new Room({ adaptiveStream: false, dynacast: false }),
      mic: undefined as LocalAudioTrack | undefined,
      join: undefined as Join | undefined,
      proof,
      id: crypto.randomUUID(),
      timers: [] as ReturnType<typeof setTimeout>[],
      audio: [] as HTMLMediaElement[],
      closed: false,
    };
    current.current = call;
    setActive(true);
    setMuted(false);
    setLines([]);
    setPartial("");
    setAudioBlocked(false);
    setStatus("Requesting microphone access…");
    let packetSequence = 0;
    let ready = false;
    function markReady() {
      if (!ready) {
        ready = true;
        setStatus("Connected · speak when ready");
      }
    }
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      call.mic = await createLocalAudioTrack({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      });
      if (call.closed) {
        call.mic.stop();
        return;
      }
      setStatus("Connecting to the synthetic voice room…");
      call.join = await request("sessions", {
        contract_version: "0.5.0",
        session_id: call.id,
        surgery_id: surgery,
        resume_token: proof,
        synthetic_only: true,
        recovery_consent: recoveryConsent,
      });
      if (call.closed) {
        void fetch(`/api/voice/sessions/${call.id}/end`, {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contract_version: "0.5.0",
            resume_token: call.proof,
            event_id: crypto.randomUUID(),
          }),
        }).catch(() => {});
        return;
      }
      call.room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
        if (track.kind === Track.Kind.Audio && participant.kind === ParticipantKind.AGENT) {
          markReady();
          const el = track.attach();
          call.audio.push(el);
          void el.play().catch(() => setAudioBlocked(true));
        }
      });
      call.room.on(RoomEvent.AudioPlaybackStatusChanged, () =>
        setAudioBlocked(!call.room.canPlaybackAudio),
      );
      call.room.on(RoomEvent.DataReceived, (bytes, participant, _kind, topic) => {
        if (
          call.closed ||
          participant?.kind !== ParticipantKind.AGENT ||
          topic !== "caregate.voice" ||
          bytes.length > 16000
        )
          return;
        let packet: Packet;
        try {
          packet = JSON.parse(new TextDecoder().decode(bytes)) as Packet;
        } catch {
          return;
        }
        if (
          packet.contract_version !== "0.5.0" ||
          packet.session_id !== call.id ||
          !Number.isInteger(packet.packet_sequence) ||
          packet.packet_sequence <= packetSequence
        )
          return;
        packetSequence = packet.packet_sequence;
        markReady();
        if (packet.type === "ready") {
          markReady();
        }
        if (packet.type === "partial" && typeof packet.text === "string") setPartial(packet.text);
        if (packet.type === "final" && typeof packet.text === "string") {
          setPartial("");
          setLines((prev) => [...prev, { id: packet.turn_id!, role: "You", text: packet.text! }]);
        }
        if (
          packet.type === "reply" &&
          packet.reply &&
          typeof packet.reply.response_text === "string"
        ) {
          setLines((prev) => [
            ...prev,
            {
              id: `${packet.turn_id}-reply`,
              role: "CareGate",
              text: packet.reply!.response_text,
              citations: packet.reply!.evidence.map(
                (e) => `${e.document_id}@${e.version}#${e.section_id}`,
              ),
            },
          ]);
        }
        if (packet.type === "interrupted") setStatus("Listening · previous audio interrupted");
        if (packet.type === "ended") {
          setStatus(
            `Session ended: ${(packet.reason ?? "completed").replaceAll("_", " ").toLowerCase()}.`,
          );
          cleanup(false);
          setActive(false);
        }
      });
      call.room.on(RoomEvent.Reconnecting, () => {
        setStatus("Connection interrupted · reconnecting…");
        reconnectTimer = setTimeout(() => {
          if (!call.closed) {
            setStatus("Reconnect grace expired. Start a new demo session.");
            cleanup(true);
            setActive(false);
          }
        }, call.join!.limits.reconnect_grace_seconds * 1000);
        call.timers.push(reconnectTimer);
      });
      call.room.on(RoomEvent.Reconnected, () => {
        clearTimeout(reconnectTimer);
        setStatus("Reconnected · speak when ready");
      });
      call.room.on(RoomEvent.Disconnected, () => {
        if (!call.closed) {
          setStatus("Voice connection closed. Start a new demo session.");
          cleanup(true);
          setActive(false);
        }
      });
      await call.room.connect(call.join.server_url, call.join.room_token);
      if (call.closed) return;
      await call.room.localParticipant.publishTrack(call.mic, { source: Track.Source.Microphone });
      await call.room.startAudio().catch(() => setAudioBlocked(true));
      call.timers.push(
        setTimeout(() => {
          if (!ready && !call.closed) {
            setStatus("The voice worker did not become ready. Check its setup and retry.");
            cleanup(true);
            setActive(false);
          }
        }, 30000),
      );
      call.timers.push(
        setTimeout(
          () => {
            if (!call.closed) {
              setStatus("Synthetic session time limit reached.");
              cleanup(true);
              setActive(false);
            }
          },
          Math.max(0, Date.parse(call.join.expires_at) - Date.now()),
        ),
      );
    } catch (error) {
      if (call.closed) return;
      const denied =
        error instanceof DOMException &&
        ["NotAllowedError", "PermissionDeniedError"].includes(error.name);
      setStatus(
        denied
          ? "Microphone access denied. Allow microphone access in your browser and retry."
          : error instanceof Error
            ? error.message
            : "Voice connection failed. Please retry.",
      );
      cleanup(true);
      setActive(false);
    }
  }

  return (
    <section
      aria-labelledby="voice-heading"
      className="mt-8 rounded-2xl border border-teal-200 bg-white p-7 shadow-sm"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={`h-3 w-3 rounded-full ${active ? "animate-pulse bg-teal-500" : "bg-slate-300"}`}
        />
        <h2 id="voice-heading" className="text-xl font-semibold">
          Try a synthetic voice conversation
        </h2>
      </div>
      <p className="mt-2 text-slate-600">
        Ask about opening hours or make a fictional request. Use a name such as Demo Alex and a
        callback ID such as DEMO-AB12. Spell ID characters separately if needed. Each request needs
        your explicit confirmation.
      </p>
      <label className="mt-5 block font-medium" htmlFor="voice-practice">
        Fictional practice
      </label>
      <select
        id="voice-practice"
        disabled={active}
        value={surgery}
        onChange={(e) => setSurgery(e.target.value)}
        className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-3"
      >
        {practices.map((p) => (
          <option key={p.surgery_id} value={p.surgery_id}>
            {p.name}
          </option>
        ))}
      </select>
      <label className="mt-4 flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          disabled={active}
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-1"
        />
        <span>
          I will use fictional information only. Audio is sent to Deepgram for speech processing;
          transcripts may also be sent to the configured language-model provider. Transcripts and
          synthetic requests are stored locally. This is not a medical service or a real booking.
        </span>
      </label>
      <fieldset className="mt-4 rounded-lg border border-slate-200 p-4 text-sm" disabled={active}>
        <legend className="px-1 font-medium">Optional simulated recovery</legend>
        <p>
          If this demo disconnects, may we create one simulated follow-up in the staff recovery
          inbox using your fictional callback ID? Nothing will be sent.
        </p>
        <label className="mt-3 flex gap-2">
          <input
            type="radio"
            name="recovery-consent"
            checked={!recoveryConsent}
            onChange={() => setRecoveryConsent(false)}
          />
          No simulated follow-up
        </label>
        <label className="mt-2 flex gap-2">
          <input
            type="radio"
            name="recovery-consent"
            checked={recoveryConsent}
            onChange={() => setRecoveryConsent(true)}
          />
          Yes, create one simulated follow-up if eligible
        </label>
      </fieldset>
      <div className="mt-5 flex flex-wrap gap-3">
        <button
          disabled={!enabled || !consent || active}
          onClick={() => void start()}
          className="rounded-lg bg-teal-800 px-5 py-3 font-semibold text-white disabled:opacity-40"
        >
          Start voice demo
        </button>
        {active && (
          <>
            <button
              className="rounded-lg border px-5 py-3"
              onClick={() => {
                const mic = current.current?.mic;
                if (mic) {
                  void (muted ? mic.unmute() : mic.mute());
                  setMuted(!muted);
                }
              }}
            >
              {muted ? "Unmute" : "Mute"}
            </button>
            <button
              className="rounded-lg border border-red-200 px-5 py-3 text-red-800"
              onClick={() => {
                cleanup(true);
                setActive(false);
                setStatus("Session ended by you. Unconfirmed requests remain drafts.");
              }}
            >
              End session
            </button>
          </>
        )}
        {audioBlocked && (
          <button
            className="rounded-lg border px-5 py-3"
            onClick={() =>
              void current.current?.room.startAudio().then(() => setAudioBlocked(false))
            }
          >
            Enable audio
          </button>
        )}
      </div>
      <p role="status" className="mt-4 text-sm font-medium text-teal-900">
        {status}
      </p>
      {lines.length > 0 && (
        <ol
          aria-label="Conversation transcript"
          className="mt-6 max-h-96 space-y-4 overflow-y-auto"
        >
          {lines.map((line) => (
            <li key={line.id} className="rounded-lg bg-slate-50 p-4">
              <p className="text-xs font-bold text-teal-800">{line.role}</p>
              <p className="mt-1 whitespace-pre-wrap">{line.text}</p>
              {line.citations?.map((c) => (
                <p key={c} className="mt-2 break-all text-xs text-slate-500">
                  Source: {c}
                </p>
              ))}
            </li>
          ))}
        </ol>
      )}
      {partial && (
        <p className="mt-4 italic text-slate-500" aria-label="Interim transcript">
          Hearing: {partial}
        </p>
      )}
    </section>
  );
}
