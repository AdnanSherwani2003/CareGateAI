import { ServiceCheck } from "./service-check";
import { VoiceDemo } from "./voice-demo";
import practices from "../../../knowledge-base/practices.json";
import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <Link href="/staff" className="float-right text-sm font-semibold text-teal-800 underline">
        Staff workspace
      </Link>
      <p className="text-sm font-bold tracking-widest text-teal-700">CAREGATE / PHASE 05</p>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
        A foundation for better reception.
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-600">
        A portfolio prototype for simulated GP practices, with browser voice, local handbook search,
        cited policy answers and confirmed synthetic requests.
      </p>
      <div
        role="note"
        className="mt-8 rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950"
      >
        <strong>Synthetic data only.</strong> No medical service, real bookings or staff messages
        are available. Do not enter patient information.
      </div>
      <section
        aria-labelledby="foundation-heading"
        className="mt-8 rounded-2xl border border-slate-200 bg-white p-7 shadow-sm"
      >
        <h2 id="foundation-heading" className="text-xl font-semibold">
          Development foundation
        </h2>
        <p className="mt-2 text-slate-600">
          Run synthetic text exercises with the local CLI. Policy answers cite versioned fictional
          handbooks when the demo catalog is enabled. Safety stops remain engineering exercises
          pending clinical review. Voice requires the separately enabled local speech worker.
        </p>
        <ServiceCheck />
      </section>
      <VoiceDemo />
      <section aria-labelledby="practice-heading" className="mt-10">
        <h2 id="practice-heading" className="text-xl font-semibold">
          Fictional practices
        </h2>
        <ul className="mt-4 grid gap-4 sm:grid-cols-3">
          {practices.map((practice) => (
            <li
              key={practice.surgery_id}
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <p className="text-xs font-bold tracking-wider text-teal-700">
                {practice.surgery_id.replace("_", " ").toUpperCase()}
              </p>
              <h3 className="mt-2 font-semibold">{practice.name}</h3>
              <p className="mt-2 text-sm text-slate-500">Versioned synthetic handbook</p>
            </li>
          ))}
        </ul>
      </section>
      <p className="mt-12 text-sm text-slate-500">
        Phase 1 smoke checks validate scaffolding. They do not evaluate AI performance or clinical
        safety.
      </p>
    </main>
  );
}
