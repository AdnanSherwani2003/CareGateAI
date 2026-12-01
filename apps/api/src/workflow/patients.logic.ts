import { BadRequestException, ConflictException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/client.js";
import type { DraftFields } from "./types.js";

export type PatientProfile = {
  surgery_id: string;
  synthetic_only: true;
  patient_id: string;
  full_name: string;
  date_of_birth: string;
  callback_id: string;
  medical_history: string[];
  allergies: string[];
  appointments: {
    appointment_id: string;
    kind: string;
    date: string;
    time: string;
    reason: string;
    status: string;
  }[];
  prescriptions: {
    prescription_id: string;
    medication_label: string;
    historical_directions: string;
    recorded_on: string;
  }[];
};
export type PatientLookup = {
  contract_version: "0.9.0";
  generation_id: string;
  expected_revision: number;
  patient_name: string;
  date_of_birth: string;
  patient_id: string;
};
export type PatientLookupAck = {
  call_id: string;
  surgery_id: string;
  generation_id: string;
  lookup_id: string;
  patient: PatientProfile | null;
};
export type PatientContext = {
  lookup: PatientLookupAck | null;
  new_patient_consent: boolean;
  generated_patient: DraftFields | null;
  lookup_fingerprint: string | null;
};
export function normalizedName(value: string) {
  return value.normalize("NFKC").replaceAll("’", "'").trim().replace(/\s+/g, " ").toLowerCase();
}
export function validDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function todayUK() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}
export function newPatientCode(surgeryId: string, callId: string) {
  return (
    "DEMO-PNEW" +
    createHash("sha256")
      .update(`caregate-new-patient-0.9:${surgeryId}:${callId}`)
      .digest("hex")
      .slice(0, 12)
      .toUpperCase()
  );
}
export async function lookupPatient(
  tx: Prisma.TransactionClient,
  surgeryId: string,
  identity: PatientLookup,
) {
  if (!validDate(identity.date_of_birth) || identity.date_of_birth > todayUK()) return null;
  const row = await tx.demoPatient.findFirst({
    where: { surgeryId, patientCode: identity.patient_id, syntheticOnly: true },
  });
  if (
    !row ||
    normalizedName(row.fullName) !== normalizedName(identity.patient_name) ||
    row.dateOfBirth.toISOString().slice(0, 10) !== identity.date_of_birth
  )
    return null;
  return profileView(tx, surgeryId, row.id);
}
export async function profileView(
  tx: Prisma.TransactionClient,
  surgeryId: string,
  id: string,
): Promise<PatientProfile> {
  const row = await tx.demoPatient.findFirstOrThrow({
    where: { id, surgeryId, syntheticOnly: true },
    include: {
      prescriptions: {
        where: { syntheticOnly: true },
        orderBy: [{ recordedOn: "desc" }, { prescriptionCode: "asc" }],
        take: 5,
      },
      appointments: {
        where: { syntheticOnly: true },
        orderBy: [{ requestedDate: "desc" }, { id: "asc" }],
        take: 10,
      },
    },
  });
  const list = (value: Prisma.JsonValue): string[] => {
    if (
      !Array.isArray(value) ||
      value.length > 10 ||
      value.some((v) => typeof v !== "string" || v.length > 160)
    )
      throw new ConflictException("INVALID_SYNTHETIC_HISTORY");
    return value as string[];
  };
  return {
    surgery_id: surgeryId,
    synthetic_only: true,
    patient_id: row.patientCode,
    full_name: row.fullName,
    date_of_birth: row.dateOfBirth.toISOString().slice(0, 10),
    callback_id: row.callbackId,
    medical_history: list(row.medicalHistory),
    allergies: list(row.allergies),
    appointments: row.appointments.map((a) => ({
      appointment_id: a.appointmentCode,
      kind: a.kind,
      date: a.requestedDate.toISOString().slice(0, 10),
      time: a.requestedTime,
      reason: a.reason,
      status: a.status,
    })),
    prescriptions: row.prescriptions.map((p) => ({
      prescription_id: p.prescriptionCode,
      medication_label: p.medicationLabel,
      historical_directions: p.historicalDirections,
      recorded_on: p.recordedOn.toISOString().slice(0, 10),
    })),
  };
}

export async function savePatientRequest(
  tx: Prisma.TransactionClient,
  surgeryId: string,
  callId: string,
  request: { id: string; intent: string; fields: Prisma.JsonValue },
  context: PatientContext,
) {
  const fields = request.fields as DraftFields;
  if (
    !fields.patient_name ||
    !fields.patient_id ||
    !validDate(fields.date_of_birth) ||
    fields.date_of_birth > todayUK()
  )
    throw new BadRequestException("PATIENT_IDENTITY_REQUIRED");
  const generated = context.generated_patient;
  let patient = await tx.demoPatient.findFirst({
    where: { surgeryId, patientCode: fields.patient_id, syntheticOnly: true },
  });
  if (
    !patient &&
    generated &&
    context.new_patient_consent &&
    ["APPOINTMENT", "BLOOD_TEST"].includes(request.intent) &&
    fields.patient_id === newPatientCode(surgeryId, callId) &&
    generated.patient_id === fields.patient_id &&
    normalizedName(generated.patient_name ?? "") === normalizedName(fields.patient_name) &&
    generated.date_of_birth === fields.date_of_birth &&
    generated.callback_id === fields.callback_id
  ) {
    patient = await tx.demoPatient.create({
      data: {
        id: randomUUID(),
        surgeryId,
        patientCode: fields.patient_id,
        fullName: fields.patient_name,
        dateOfBirth: new Date(fields.date_of_birth),
        callbackId: fields.callback_id!,
        medicalHistory: [],
        allergies: [],
        syntheticOnly: true,
      },
    });
  }
  if (
    !patient ||
    normalizedName(patient.fullName) !== normalizedName(fields.patient_name) ||
    patient.dateOfBirth.toISOString().slice(0, 10) !== fields.date_of_birth ||
    patient.callbackId !== fields.callback_id
  )
    throw new ConflictException("PATIENT_IDENTITY_NOT_VERIFIED");
  await tx.intakeRequest.update({ where: { id: request.id }, data: { patientId: patient.id } });
  if (["APPOINTMENT", "BLOOD_TEST"].includes(request.intent)) {
    if (
      !validDate(fields.preferred_date) ||
      fields.preferred_date < todayUK() ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(fields.preferred_time ?? "") ||
      !fields.reason
    )
      throw new BadRequestException("APPOINTMENT_DETAILS_REQUIRED");
    await tx.demoAppointment.create({
      data: {
        id: randomUUID(),
        surgeryId,
        patientId: patient.id,
        requestId: request.id,
        appointmentCode: "DEMO-A" + request.id.replaceAll("-", "").slice(0, 20).toUpperCase(),
        kind: request.intent,
        requestedDate: new Date(fields.preferred_date),
        requestedTime: fields.preferred_time!,
        reason: fields.reason,
        status: "REQUESTED_DEMO",
        syntheticOnly: true,
      },
    });
  } else if (request.intent === "REPEAT_PRESCRIPTION") {
    const prescription = await tx.demoPrescription.findFirst({
      where: {
        surgeryId,
        patientId: patient.id,
        prescriptionCode: fields.prescription_id ?? "",
        syntheticOnly: true,
      },
    });
    if (!prescription) throw new ConflictException("RECORDED_PRESCRIPTION_REQUIRED");
    await tx.demoRepeatRequest.create({
      data: {
        id: randomUUID(),
        surgeryId,
        patientId: patient.id,
        requestId: request.id,
        prescriptionId: prescription.id,
        status: "AWAITING_DEMO_REVIEW",
        syntheticOnly: true,
      },
    });
  } else if (request.intent === "CANCELLATION") {
    const appointment = await tx.demoAppointment.findFirst({
      where: {
        surgeryId,
        patientId: patient.id,
        appointmentCode: fields.appointment_id ?? "",
        syntheticOnly: true,
        status: "REQUESTED_DEMO",
      },
    });
    if (!appointment) throw new ConflictException("PENDING_DEMO_APPOINTMENT_REQUIRED");
    // The existing intake is the cancellation request. No real or historical appointment is changed.
  }
}

export function validatePatientDetails(
  fields: DraftFields,
  intent: string,
  context: PatientContext,
) {
  const source = context.lookup?.patient;
  const generated = context.new_patient_consent ? context.generated_patient : null;
  if (
    !fields.patient_name ||
    !fields.patient_id ||
    !validDate(fields.date_of_birth) ||
    fields.date_of_birth > todayUK() ||
    !(
      (source &&
        source.patient_id === fields.patient_id &&
        normalizedName(source.full_name) === normalizedName(fields.patient_name) &&
        source.date_of_birth === fields.date_of_birth &&
        source.callback_id === fields.callback_id) ||
      (generated &&
        generated.patient_id === fields.patient_id &&
        generated.patient_name === fields.patient_name &&
        generated.date_of_birth === fields.date_of_birth &&
        generated.callback_id === fields.callback_id)
    )
  )
    throw new BadRequestException("VERIFIED_PATIENT_REQUIRED");
  if (
    ["APPOINTMENT", "BLOOD_TEST"].includes(intent) &&
    (!validDate(fields.preferred_date) ||
      fields.preferred_date < todayUK() ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(fields.preferred_time ?? "") ||
      !fields.reason)
  )
    throw new BadRequestException("APPOINTMENT_DETAILS_REQUIRED");
  if (
    intent === "REPEAT_PRESCRIPTION" &&
    !source?.prescriptions.some((p) => p.prescription_id === fields.prescription_id)
  )
    throw new BadRequestException("RECORDED_PRESCRIPTION_REQUIRED");
  if (
    intent === "CANCELLATION" &&
    !source?.appointments.some(
      (a) => a.appointment_id === fields.appointment_id && a.status === "REQUESTED_DEMO",
    )
  )
    throw new BadRequestException("PENDING_DEMO_APPOINTMENT_REQUIRED");
}
