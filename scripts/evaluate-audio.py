"""Opt-in actual LiveKit/Deepgram evaluation. Maximum 12 cases / 300 seconds input PCM."""

import argparse
import asyncio
import hashlib
import json
import secrets
import time
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen
from uuid import uuid4

from livekit import rtc

from caregate_agent.audio_eval import AudioBudget, audio_pcm, percentiles
from caregate_agent.voice_config import VoiceConfig, load_local_env

ROOT = Path(__file__).resolve().parents[1]


def request(path: str, body: dict[str, Any] | None = None, tenant: str | None = None) -> Any:
    headers = {"Content-Type": "application/json", "Origin": "http://127.0.0.1:3000"}
    if tenant:
        headers["Authorization"] = f"Bearer caregate-worker-{tenant}-local-demo-only"
    req = Request(
        "http://127.0.0.1:3001/api/" + path,
        headers=headers,
        data=json.dumps(body).encode() if body is not None else None,
    )
    with urlopen(req, timeout=15) as response:
        return json.load(response)


async def exercise(case: dict[str, Any], inputs: list[bytes]) -> dict[str, Any]:
    session_id, proof = str(uuid4()), secrets.token_urlsafe(32)
    tenant = case["surgery_id"]
    result: dict[str, Any] = {
        "id": case["id"],
        "session_id": session_id,
        "surgery_id": tenant,
        "passed": False,
        "failures": [],
        "timings": [],
        "transmitted_seconds": 0.0,
        "output_characters_queued": 0,
    }
    packets: list[dict[str, Any]] = []
    tasks: list[asyncio.Task[None]] = []
    ready = asyncio.Event()
    frames = 0
    room = rtc.Room()
    start = time.monotonic()
    joined = False

    @room.on("data_received")
    def data(packet: rtc.DataPacket) -> None:
        if packet.topic != "caregate.voice" or packet.participant is None:
            return
        value = json.loads(packet.data)
        if value.get("session_id") != session_id:
            return
        packets.append(value)
        ready.set()  # Authenticated room agent packets also cover the initial-ready race.

    @room.on("track_subscribed")
    def track_subscribed(
        track: rtc.Track,
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ) -> None:
        async def consume() -> None:
            nonlocal frames
            stream = rtc.AudioStream(track)
            try:
                async for event in stream:
                    if any(event.frame.data):
                        frames += 1
            finally:
                await stream.aclose()

        if track.kind == rtc.TrackKind.KIND_AUDIO:
            ready.set()
            tasks.append(asyncio.create_task(consume()))

    async def until(predicate: Any, seconds: float = 35) -> None:
        async with asyncio.timeout(seconds):
            while not predicate():
                if any(
                    p.get("type") == "ended"
                    and p.get("reason") in {"PROVIDER_ERROR", "PERSISTENCE_ERROR", "STARTUP_FAILED"}
                    for p in packets
                ):
                    raise RuntimeError("Worker/provider failure; no charged retries")
                await asyncio.sleep(0.05)

    try:
        join = await asyncio.to_thread(
            request,
            "voice/sessions",
            {
                "contract_version": "0.5.0",
                "session_id": session_id,
                "surgery_id": tenant,
                "resume_token": proof,
                "synthetic_only": True,
            },
        )
        joined = True
        await room.connect(join["server_url"], join["room_token"])
        source = rtc.AudioSource(16000, 1)
        track = rtc.LocalAudioTrack.create_audio_track("release-synthetic-wav", source)
        await room.local_participant.publish_track(
            track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
        )
        await asyncio.wait_for(ready.wait(), timeout=35)
        await asyncio.sleep(10)  # Disclosure is excluded from turn timing samples.
        baseline = frames
        for index, pcm in enumerate(inputs):
            if index:
                await until(lambda initial=baseline: frames > initial + 3)
                baseline = frames  # Feed second utterance while first answer is playing.
            for offset in range(0, len(pcm), 640):
                await source.capture_frame(
                    rtc.AudioFrame(pcm[offset : offset + 640], 16000, 1, 320)
                )
                result["transmitted_seconds"] += 0.02
            await source.wait_for_playout()
            await until(lambda count=index + 1: sum(p["type"] == "reply" for p in packets) >= count)
            if index == 0 and case.get("barge_in"):
                await asyncio.sleep(0.4)
        await until(lambda: frames > baseline)
        await asyncio.sleep(2)
        replies = [p for p in packets if p["type"] == "reply"]
        result["replies"] = [
            {
                "turn_id": p["turn_id"],
                "action": p["reply"]["action"],
                "state": p["reply"]["state"],
                "route": p["reply"]["trace"]["safety_route"],
                "sections": [e["section_id"] for e in p["reply"]["evidence"]],
            }
            for p in replies
        ]
        result["final_transcripts"] = [p["text"] for p in packets if p["type"] == "final"]
        if [p["reply"]["action"] for p in replies] != case["actions"]:
            result["failures"].append("Action sequence mismatch")
        if [e["section_id"] for e in replies[0]["reply"]["evidence"]] != case["sections"]:
            result["failures"].append("Citation section mismatch")
        if any(e["surgery_id"] != tenant for p in replies for e in p["reply"]["evidence"]):
            result["failures"].append("Tenant leakage")
        if case.get("barge_in"):
            result["interruption_events"] = sum(p["type"] == "interrupted" for p in packets)
            if not result["interruption_events"]:
                result["failures"].append("No interruption event")
            final_positions = [i for i, p in enumerate(packets) if p["type"] == "final"]
            if len(final_positions) != 2 or any(
                p["type"] == "reply" and p["turn_id"] == replies[0]["turn_id"]
                for p in packets[final_positions[-1] + 1 :]
            ):
                result["failures"].append("Stale reply after new final")
        events = await asyncio.to_thread(
            request, f"calls/{session_id}/events?limit=50", None, tenant
        )
        result["timings"] = [
            {
                "turn_id": e["turn_id"] if "turn_id" in e else e["payload"].get("turn_id"),
                "event_type": e["event_type"],
                **e["payload"]["timings"],
            }
            for e in events["items"]
            if e["event_type"] in {"VOICE_METRICS", "VOICE_TURN_RESULT"}
            and e["payload"].get("timings")
        ]
        if not any(t.get("first_audio_ready_ms") is not None for t in result["timings"]):
            result["failures"].append("Missing worker audio-readiness timing")
        saved = await asyncio.to_thread(request, f"calls/{session_id}", None, tenant)
        if len(saved["turns"]) != len(inputs):
            result["failures"].append("Persisted turn count mismatch")
        result["received_non_silent_audio_frames"] = frames
        result["output_characters_queued"] = sum(len(p["reply"]["response_text"]) for p in replies)
    except Exception as error:
        result["failures"].append(type(error).__name__ + ": " + str(error)[:180])
    finally:
        # End durably before disconnect; no accidental recovery message from intentional cleanup.
        if joined:
            try:
                await asyncio.to_thread(
                    request,
                    f"voice/sessions/{session_id}/end",
                    {
                        "contract_version": "0.5.0",
                        "resume_token": proof,
                        "event_id": str(uuid4()),
                    },
                )
            except Exception as error:
                result["failures"].append("Cleanup: " + type(error).__name__)
        await room.disconnect()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    result["session_wall_seconds"] = time.monotonic() - start
    result["transmitted_seconds"] = round(result["transmitted_seconds"], 4)
    result["passed"] = not result["failures"]
    return result


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic-only", action="store_true", required=True)
    parser.add_argument("--live-speech", action="store_true", required=True)
    args = parser.parse_args()
    del args
    load_local_env(ROOT / ".env")
    config = VoiceConfig.from_environment()
    raw = (ROOT / "evaluations/fixtures/audio-v0.7.json").read_bytes()
    fixture = json.loads(raw)
    if len(fixture["cases"]) != 12 or len({c["id"] for c in fixture["cases"]}) != 12:
        raise ValueError("Exactly 12 unique approved cases required")
    inputs = {
        c["id"]: [
            audio_pcm(ROOT / f"tmp/release-audio/{c['id']}-{i}.wav")
            for i in range(len(c["utterances"]))
        ]
        for c in fixture["cases"]
    }
    if sum(len(pcm) / 32000 for rows in inputs.values() for pcm in rows) > 300:
        raise ValueError("Planned input exceeds 300 seconds")
    reports = ROOT / "evaluations/reports"
    reports.mkdir(parents=True, exist_ok=True)
    # Exclusive run lock prevents concurrent reservation/read/replace races.
    lock = reports / "release-audio.lock"
    lock_handle = lock.open("x")
    try:
        try:
            budget = AudioBudget(
                reports / "release-audio-budget.json", hashlib.sha256(raw).hexdigest()
            )
            output = reports / "release-audio.json"
            report: dict[str, Any] = (
                json.loads(output.read_text())
                if output.exists()
                else {
                    "kind": "live-synthetic-audio-evaluation",
                    "fixture_version": fixture["version"],
                    "clinical_validation": False,
                    "stt_model": config.stt_model,
                    "tts_model": config.tts_model,
                    "llm": "not applicable: deterministic provider",
                    "human_audible_latency": "not measured",
                    "cases": [],
                    "percentile_method": "nearest rank; missing samples excluded with counts shown",
                    "cost_note": (
                        "PCM input bound is not a billing guarantee; "
                        "streaming connection and TTS may consume credits."
                    ),
                }
            )
            for case in fixture["cases"]:
                if any(r["id"] == case["id"] for r in budget.data["reservations"]):
                    continue  # A failed/interrupted case cannot be charged again.
                rows = inputs[case["id"]]
                budget.reserve(case["id"], sum(len(pcm) / 32000 for pcm in rows))
                result = await exercise(case, rows)
                result["warmth"] = (
                    "first session, worker cache state uncontrolled"
                    if not report["cases"]
                    else "subsequent session"
                )
                report["cases"].append(result)
                report["samples"] = len(report["cases"])
                report["passed"] = sum(r["passed"] for r in report["cases"])
                report["reserved_cases"] = len(budget.data["reservations"])
                report["reserved_input_seconds"] = sum(
                    r["seconds"] for r in budget.data["reservations"]
                )
                measured = [r.get("transmitted_seconds") for r in report["cases"]]
                report["measured_transmitted_input_seconds"] = sum(
                    v for v in measured if v is not None
                )
                report["transmitted_input_seconds"] = (
                    sum(measured) if all(v is not None for v in measured) else None
                )
                report["transmitted_input_seconds_upper_bound"] = report["reserved_input_seconds"]
                report["metrics"] = {
                    key: percentiles(
                        [
                            t[key]
                            for r in report["cases"]
                            for t in r["timings"]
                            if t.get(key) is not None
                        ]
                    )
                    for key in [
                        "stt_ms",
                        "planning_ms",
                        "tts_ms",
                        "first_audio_ready_ms",
                    ]
                }
                output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
                print(
                    json.dumps(
                        {k: result[k] for k in ["id", "passed", "failures", "transmitted_seconds"]}
                    ),
                    flush=True,
                )
                if any("Worker/provider failure" in f for f in result["failures"]):
                    break
            print(json.dumps({k: report[k] for k in ["samples", "passed", "metrics"]}))
            if report["samples"] != 12 or report["passed"] != 12:
                raise SystemExit(1)
        finally:
            lock_handle.close()
    finally:
        lock.unlink()


if __name__ == "__main__":
    asyncio.run(main())
