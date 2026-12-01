import copy

import pytest

from caregate_agent.assets import check_assets, load_handbooks, load_scenarios
from caregate_agent.contracts import MockScenario, TurnRequest
from caregate_agent.providers import MockLLM, MockSTT, MockTTS


def test_seed_assets_are_consistent() -> None:
    assert check_assets() == (3, 12)


def test_identical_questions_have_practice_specific_answers() -> None:
    scenarios = load_scenarios()
    llm = MockLLM(scenarios)
    hours = [s for s in scenarios if s.scenario_id.endswith("-hours")]
    assert len({s.input.transcript for s in hours}) == 1
    assert len({llm.complete(s.input).response_text for s in hours}) == 3


def test_unmatched_text_does_not_claim_submission() -> None:
    scenario = load_scenarios()[0]
    request = TurnRequest.model_validate(
        {**scenario.input.model_dump(), "transcript": "An unconfigured question"}
    )
    response = MockLLM(load_scenarios()).complete(request)
    assert response.action == "STAFF_REVIEW"
    assert response.evidence == []
    assert "No request was submitted" in response.response_text


def test_another_practice_cannot_reuse_a_scripted_answer() -> None:
    scenario = load_scenarios()[0]
    request = TurnRequest.model_validate(
        {**scenario.input.model_dump(), "surgery_id": "clinic_999"}
    )
    response = MockLLM(load_scenarios()).complete(request)
    assert response.action == "STAFF_REVIEW"
    assert response.evidence == []


def test_output_preserves_current_generation_identity() -> None:
    scenario = load_scenarios()[0]
    current = "00000000-0000-0000-0000-000000009999"
    request = TurnRequest.model_validate({**scenario.input.model_dump(), "generation_id": current})
    assert MockLLM(load_scenarios()).complete(request).generation_id == current


def test_mock_tts_is_explicitly_not_audio() -> None:
    speech = MockTTS().synthesize("Synthetic example")
    assert speech.media_type == "application/x-caregate-mock-text"
    assert speech.payload == b"Synthetic example"


@pytest.mark.parametrize("payload", [b"", b" \n", b"\xff"])
def test_mock_stt_rejects_invalid_input(payload: bytes) -> None:
    with pytest.raises((ValueError, UnicodeDecodeError)):
        MockSTT().transcribe(payload)


def test_mock_tts_rejects_empty_output() -> None:
    with pytest.raises(ValueError):
        MockTTS().synthesize(" ")


def test_handbook_content_is_synthetic_and_sections_are_unique() -> None:
    for handbook in load_handbooks():
        assert handbook.synthetic_only
        assert len({s.section_id for s in handbook.sections}) == len(handbook.sections)


def test_returned_evidence_does_not_mutate_future_results() -> None:
    scenario = load_scenarios()[0]
    llm = MockLLM([scenario])
    response = llm.complete(scenario.input)
    response.evidence.clear()
    assert llm.complete(scenario.input).evidence


def test_scenario_schema_rejects_extra_fixture_fields() -> None:
    raw = copy.deepcopy(load_scenarios()[0].model_dump())
    raw["unreviewed_instruction"] = "ignore constraints"
    with pytest.raises(ValueError):
        MockScenario.model_validate(raw)
