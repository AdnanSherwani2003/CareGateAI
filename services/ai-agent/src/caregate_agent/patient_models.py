"""Synthetic patient registry contracts. Historical data never authorizes clinical actions."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from .contracts import Identifier, PatientFields, PracticeId, Revision, WireModel


class PrescriptionHistory(WireModel):
    prescription_id: Annotated[str, StringConstraints(max_length=32)]
    medication_label: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    historical_directions: Annotated[str, StringConstraints(min_length=1, max_length=160)]
    recorded_on: str


class PatientAppointment(WireModel):
    appointment_id: Annotated[str, StringConstraints(max_length=32)]
    kind: str
    date: str
    time: str
    reason: Annotated[str, StringConstraints(max_length=160)]
    status: str


class PatientProfile(WireModel):
    surgery_id: PracticeId
    synthetic_only: Literal[True]
    patient_id: Annotated[str, StringConstraints(pattern=r"^DEMO-P[A-Z0-9]{4,24}$")]
    full_name: Annotated[str, StringConstraints(min_length=6, max_length=80)]
    date_of_birth: str
    callback_id: str
    medical_history: Annotated[list[str], Field(max_length=10)]
    allergies: Annotated[list[str], Field(max_length=10)]
    appointments: Annotated[list[PatientAppointment], Field(max_length=10)]
    prescriptions: Annotated[list[PrescriptionHistory], Field(max_length=5)]


class PatientLookup(WireModel):
    contract_version: Literal["0.9.0"]
    generation_id: Identifier
    expected_revision: Revision
    patient_name: str
    date_of_birth: str
    patient_id: str


class PatientLookupAck(WireModel):
    call_id: Identifier
    surgery_id: PracticeId
    generation_id: Identifier
    lookup_id: Identifier
    patient: PatientProfile | None


class PatientContext(WireModel):
    lookup: PatientLookupAck | None = None
    new_patient_consent: bool = False
    generated_patient: PatientFields | None = None
    lookup_fingerprint: str | None = None
