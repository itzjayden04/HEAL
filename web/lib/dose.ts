// What actually happened to a dose, in one place. Every screen asks these, so the ward, the prescriber's card,
// the pharmacy panel and the nurse's gauges can never disagree about the same dose.
//
// They mirror the server's own tests, which the screens must not second-guess:
//   doseWasGiven      api/app/routers/clinical.py `_was_given`
//   pharmacyVerified  the `verified` flag written on the Give task when an order is verified
// A task simply being closed is NOT either of those: "Not given" closes a task, and so does a cancelled order.
import type { Task } from "./types";

/** A dose to give. Only these tasks carry the medicine order they came from. */
export const isDoseTask = (t: Task) => !!t.payload?.approval_id;

/** What the nurse recorded: "Given", "Given late", "Not given". Empty until someone records the dose. */
export function doseOutcome(t?: Task | null): string {
  const v = t?.payload?.fulfil?.outcome;
  return typeof v === "string" ? v : "";
}

/**
 * The dose went into the patient. A recorded outcome decides it; only when nothing was recorded does a closed
 * task mean it was given, which is how tasks made before the outcome existed were ticked off. A dose closed
 * because the order was cancelled was never given.
 */
export function doseWasGiven(t?: Task | null): boolean {
  if (!t || t.payload?.not_needed) return false;
  const outcome = doseOutcome(t);
  return outcome ? outcome !== "Not given" : t.status === "done";
}

/** The dose was recorded as not given, or the order was cancelled before it. Not given is not "waiting". */
export function doseNotGiven(t?: Task | null): boolean {
  if (!t) return false;
  return !!t.payload?.not_needed || doseOutcome(t) === "Not given";
}

/** A pharmacist has checked this order. The flag the verify endpoint writes, never "the task is closed". */
export const pharmacyVerified = (t?: Task | null) => !!t?.payload?.verified;

/** A dose the pharmacist has not checked yet. Tasks made before the block existed are still "pending", so the
 *  test is the order's own state, not the task status: no dose is started, ticked or recorded as given first. */
export const waitingForPharmacy = (t: Task) => isDoseTask(t) && !pharmacyVerified(t) && t.status !== "done";

export const PHARMACY_WAIT = "Pharmacy has not checked this order yet.";
