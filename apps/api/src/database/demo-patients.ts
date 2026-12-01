import { createHash } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";

export const PATIENT_SEED = "synthetic-patients-0.9.0";
const names = [
  "Alex Morgan",
  "Jamie Patel",
  "Riley Bennett",
  "Sam Taylor",
  "Casey Reed",
  "Morgan Ellis",
  "Avery Hayes",
  "Jordan Wells",
  "Robin Blake",
  "Taylor Quinn",
  "Charlie Brooks",
  "Cameron Lane",
  "Drew Harper",
  "Skyler Moore",
  "Emery Shaw",
  "Reese Parker",
  "Rowan Scott",
  "Finley Cole",
  "Blair Sutton",
  "Ellis Grant",
];

export function patientSpecs(surgeryId: string, count: number) {
  if (!/^clinic_00[123]$/.test(surgeryId) || !Number.isInteger(count) || count < 1 || count > 20)
    throw new Error("Synthetic seed requires 1–20 patients per registered practice");
  const clinic = surgeryId.slice(-1);
  return Array.from({ length: count }, (_, index) => {
    const hash = createHash("sha256").update(`${PATIENT_SEED}:${surgeryId}:${index}`).digest();
    const number = String(index + 1).padStart(3, "0");
    return {
      patientCode: `DEMO-P${clinic}${number}`,
      fullName: "Demo " + names[(index * 7 + Number(clinic) * 3) % names.length],
      dateOfBirth: `${1960 + (hash[0]! % 40)}-${String(1 + (hash[1]! % 12)).padStart(2, "0")}-${String(1 + (hash[2]! % 28)).padStart(2, "0")}`,
      callbackId: `DEMO-C${clinic}${number}`,
      medicalHistory: [
        "Fictional annual health review",
        index % 2 ? "Demo condition Beta (invented)" : "Demo condition Alpha (invented)",
      ],
      allergies: index % 3 ? ["Demo allergen Gamma (invented)"] : [],
      prescriptions: Array.from({ length: 1 + (index % 2) }, (_, ordinal) => ({
        prescriptionCode: `DEMO-RX${clinic}${number}${ordinal + 1}`,
        medicationLabel: `Demo Medicine ${ordinal ? "Beta" : "Alpha"} (fictional, not a real medication)`,
        historicalDirections: `Historical fictional schedule ${ordinal ? "B" : "A"}; not dosing instructions`,
      })),
      appointmentCode: `DEMO-A${clinic}${number}`,
    };
  });
}

export async function seedPatients(db: PrismaClient, surgeryId: string, count: number) {
  for (const spec of patientSpecs(surgeryId, count)) {
    const { prescriptions, appointmentCode, ...data } = spec;
    const patient = await db.demoPatient.upsert({
      where: { surgeryId_patientCode: { surgeryId, patientCode: spec.patientCode } },
      create: {
        id: crypto.randomUUID(),
        surgeryId,
        ...data,
        dateOfBirth: new Date(spec.dateOfBirth + "T00:00:00Z"),
        syntheticOnly: true,
        seedVersion: PATIENT_SEED,
      },
      update: {},
    });
    for (const prescription of prescriptions)
      await db.demoPrescription.upsert({
        where: {
          surgeryId_prescriptionCode: {
            surgeryId,
            prescriptionCode: prescription.prescriptionCode,
          },
        },
        create: {
          id: crypto.randomUUID(),
          surgeryId,
          patientId: patient.id,
          ...prescription,
          recordedOn: new Date("2026-01-15T00:00:00Z"),
          syntheticOnly: true,
        },
        update: {},
      });
    await db.demoAppointment.upsert({
      where: { surgeryId_appointmentCode: { surgeryId, appointmentCode } },
      create: {
        id: crypto.randomUUID(),
        surgeryId,
        patientId: patient.id,
        appointmentCode,
        kind: "APPOINTMENT",
        requestedDate: new Date("2026-02-10T00:00:00Z"),
        requestedTime: "11:00",
        reason: "Fictional previous general appointment",
        status: "COMPLETED_DEMO",
        syntheticOnly: true,
      },
      update: {},
    });
  }
}
