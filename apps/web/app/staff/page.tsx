import Link from "next/link";
import { StaffConsole } from "./staff-console";

export default function StaffPage() {
  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      <Link href="/" className="text-sm font-semibold text-teal-800">
        ← Caller demo
      </Link>
      <p className="mt-8 text-sm font-bold tracking-widest text-teal-700">CAREGATE / STAFF</p>
      <h1 className="mt-3 text-4xl font-semibold">Practice workspace</h1>
      <p className="mt-3 text-slate-600">
        Synthetic requests, conversation evidence and a simulated recovery inbox. Reviewing a
        request does not book an appointment or contact a patient.
      </p>
      <StaffConsole />
    </main>
  );
}
