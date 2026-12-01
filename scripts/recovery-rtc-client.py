"""Synthetic no-microphone LiveKit join/drop; never dispatches a speech agent."""

import argparse
import asyncio
import json
from pathlib import Path
from urllib.request import Request, urlopen

from livekit import rtc

from caregate_agent.voice_models import VoiceJoin


async def run(path: Path) -> None:
    fixture = json.loads(path.read_text())
    request = Request(
        f"http://127.0.0.1:3001/api/voice/sessions/{fixture['id']}/token",
        method="POST",
        data=json.dumps({"contract_version": "0.5.0", "resume_token": fixture["proof"]}).encode(),
        headers={"Content-Type": "application/json"},
    )

    def join() -> VoiceJoin:
        with urlopen(request, timeout=10) as response:
            return VoiceJoin.model_validate_json(response.read())

    context = await asyncio.to_thread(join)
    room = rtc.Room()
    try:
        await room.connect(context.server_url, context.room_token)
        await asyncio.sleep(2)
    finally:
        await room.disconnect()
    print("Synthetic participant joined and disconnected; no audio or speech dispatch.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic-only", required=True, action="store_true")
    parser.add_argument("--fixture", required=True, type=Path)
    args = parser.parse_args()
    asyncio.run(run(args.fixture))
