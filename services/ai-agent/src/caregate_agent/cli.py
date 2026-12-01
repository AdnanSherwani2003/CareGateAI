"""Executable mock pipeline and foundation health server."""

import argparse
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .assets import check_assets, load_scenarios
from .contracts import CONTRACT_VERSION, MockScenario, TurnRequest
from .providers import MockLLM, MockSTT, MockTTS
from .retrieval_cli import add_retrieval_parsers, run_retrieval
from .text_cli import add_chat_parser, run_chat


def run_scenario(scenario: MockScenario, llm: MockLLM) -> dict[str, object]:
    transcript = MockSTT().transcribe(scenario.input.transcript.encode("utf-8"))
    request = TurnRequest.model_validate({**scenario.input.model_dump(), "transcript": transcript})
    response = llm.complete(request)
    speech = MockTTS().synthesize(response.response_text)
    return {
        "scenario_id": scenario.scenario_id,
        "kind": "mock-contract-smoke",
        "passed": response == scenario.expected,
        "response": response.model_dump(),
        "output_media_type": speech.media_type,
        "live_voice": False,
    }


class HealthHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path not in {"/health/live", "/health/ready"}:
            self.send_error(404)
            return
        payload = json.dumps(
            {"status": "ok", "mode": "mock", "scope": "foundation", "live_voice": False}
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format: str, *args: object) -> None:
        pass  # Avoid logging request paths/payloads in the synthetic foundation server.


def main() -> None:
    if os.environ.get("CAREGATE_MODE", "mock") != "mock":
        raise SystemExit("CareGate supports CAREGATE_MODE=mock only")
    parser = argparse.ArgumentParser(description="CareGate mock foundation; no clinical service")
    sub = parser.add_subparsers(dest="command", required=True)
    add_chat_parser(sub)
    add_retrieval_parsers(sub)
    demo = sub.add_parser("demo", help="Run a named, scripted fixture (not live inference)")
    demo.add_argument("--scenario", default="routine-maple-hours")
    evaluate = sub.add_parser("evaluate", help="Run mock contract smoke checks only")
    evaluate.add_argument("--output", type=Path)
    sub.add_parser("check-assets")
    serve = sub.add_parser("serve", help="Expose foundation health only; no voice endpoint")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=3002)
    args = parser.parse_args()
    if args.command == "chat":
        run_chat(args)
        return
    if args.command in {
        "index-policies",
        "policy-status",
        "rollback-policies",
        "evaluate-retrieval",
    }:
        run_retrieval(args)
        return
    practices, count = check_assets()
    scenarios = load_scenarios()
    if args.command == "check-assets":
        print(json.dumps({"practices": practices, "scenarios": count}))
    elif args.command == "serve":
        ThreadingHTTPServer((args.host, args.port), HealthHandler).serve_forever()
    elif args.command == "demo":
        scenario = next((s for s in scenarios if s.scenario_id == args.scenario), None)
        if scenario is None:
            parser.error("Unknown scenario; see evaluations/fixtures/mock-scenarios.json")
        print(json.dumps(run_scenario(scenario, MockLLM(scenarios)), indent=2))
    else:
        llm = MockLLM(scenarios)
        results = [run_scenario(s, llm) for s in scenarios]
        report = {
            "kind": "mock-contract-smoke",
            "contract_version": CONTRACT_VERSION,
            "clinical_safety_evaluated": False,
            "ai_quality_evaluated": False,
            "total": len(results),
            "passed": sum(r["passed"] is True for r in results),
            "results": results,
        }
        output = json.dumps(report, indent=2) + "\n"
        if args.output:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(output, encoding="utf-8")
        print(output)
        if report["passed"] != report["total"]:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
