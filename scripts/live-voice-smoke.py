"""Opt-in real speech check. Uses credits. Input must be a fictional opening-hours question."""

import argparse
import asyncio
import json
import secrets
import wave
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4

from livekit import rtc

from caregate_agent.backend import BackendClient


def post(path: str, body: dict[str, object]) -> dict[str, object]:
    request = Request(
        "http://127.0.0.1:3001/api/voice/" + path,
        data=json.dumps(body).encode(),
        method="POST",
        headers={"Content-Type": "application/json", "Origin": "http://127.0.0.1:3000"},
    )
    with urlopen(request, timeout=15) as response:
        result: dict[str, object] = json.load(response)
        return result


async def exercise(audio: Path, output: Path) -> None:
    session_id, proof = str(uuid4()), secrets.token_urlsafe(32)
    join = await asyncio.to_thread(
        post,
        "sessions",
        {
            "contract_version": "0.5.0",
            "session_id": session_id,
            "surgery_id": "clinic_001",
            "resume_token": proof,
            "synthetic_only": True,
        },
    )
    room = rtc.Room()
    ready, answered = asyncio.Event(), asyncio.Event()
    packets: list[dict[str, object]] = []
    audio_frames = 0
    tasks: list[asyncio.Task[None]] = []

    @room.on("data_received")
    def data(packet: rtc.DataPacket) -> None:
        if packet.topic != "caregate.voice":
            return
        value: dict[str, object] = json.loads(packet.data)
        packets.append(value)
        if value["type"] == "ready":
            ready.set()
        if value["type"] == "reply":
            answered.set()

    @room.on("track_subscribed")
    def track_subscribed(
        track: rtc.Track,
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ) -> None:
        async def consume() -> None:
            nonlocal audio_frames
            stream = rtc.AudioStream(track)
            try:
                async for event in stream:
                    if any(event.frame.data):
                        audio_frames += 1
            finally:
                await stream.aclose()

        if track.kind == rtc.TrackKind.KIND_AUDIO:
            tasks.append(asyncio.create_task(consume()))

    try:
        await room.connect(str(join["server_url"]), str(join["room_token"]))
        source = rtc.AudioSource(16000, 1)
        track = rtc.LocalAudioTrack.create_audio_track("synthetic-wav", source)
        await room.local_participant.publish_track(
            track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
        )
        await asyncio.wait_for(ready.wait(), timeout=35)
        await asyncio.sleep(15)  # Let the initial disclosure finish before the question.
        with wave.open(str(audio), "rb") as wav:
            if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (
                16000,
                1,
                2,
            ):
                raise ValueError("Expected 16 kHz mono PCM16 fictional speech")
            pcm = wav.readframes(wav.getnframes()) + bytes(16000 * 2)
        baseline = audio_frames
        for offset in range(0, len(pcm), 640):
            chunk = pcm[offset : offset + 640].ljust(640, b"\0")
            await source.capture_frame(rtc.AudioFrame(chunk, 16000, 1, 320))
        await source.wait_for_playout()
        await asyncio.wait_for(answered.wait(), timeout=35)
        await asyncio.sleep(3)
        reply = next(p["reply"] for p in packets if p["type"] == "reply")
        if (
            not isinstance(reply, dict)
            or reply.get("action") != "ANSWER"
            or not reply.get("evidence")
        ):
            raise ValueError("Expected a cited synthetic policy answer")
        client = BackendClient(
            "http://127.0.0.1:3001", "caregate-worker-clinic_001-local-demo-only"
        )
        saved = await asyncio.to_thread(client.read_call, session_id)

        def read_timings() -> list[dict[str, object]]:
            audit = Request(
                f"http://127.0.0.1:3001/api/calls/{session_id}/events?limit=50",
                headers={"Authorization": "Bearer caregate-worker-clinic_001-local-demo-only"},
            )
            with urlopen(audit, timeout=10) as response:
                events = json.load(response)["items"]
                return [
                    e["payload"]["timings"] for e in events if e["event_type"] == "VOICE_METRICS"
                ]

        timings = await asyncio.to_thread(read_timings)
        if not timings or not any(t.get("tts_ms") is not None for t in timings):
            raise ValueError("Missing actual first-frame TTS timing")
        result = {
            "kind": "live-synthetic-voice-smoke",
            "session_id": session_id,
            "ready": ready.is_set(),
            "partial_events": sum(p["type"] == "partial" for p in packets),
            "final_events": sum(p["type"] == "final" for p in packets),
            "cited_answer": True,
            "persisted_turns": len(saved.turns),
            "received_non_silent_audio_frames": audio_frames - baseline,
            "clinical_validation": False,
            "human_microphone_test": False,
            "worker_audio_timings": timings,
        }
        if audio_frames <= baseline or len(saved.turns) != 1:
            raise ValueError("Missing return audio or durable turn")
        output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(result))
    finally:
        await room.disconnect()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await asyncio.to_thread(
            post,
            f"sessions/{session_id}/end",
            {
                "contract_version": "0.5.0",
                "resume_token": proof,
                "event_id": str(uuid4()),
            },
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live-speech", action="store_true", required=True)
    parser.add_argument("--synthetic-only", action="store_true", required=True)
    parser.add_argument("--audio", type=Path, required=True)
    parser.add_argument(
        "--output", type=Path, default=Path("evaluations/reports/live-voice-smoke.json")
    )
    args = parser.parse_args()
    asyncio.run(exercise(args.audio, args.output))
