import type { Candidate } from "@/types";

/**
 * Whether a candidate's profile has reached the point where it is shown to
 * operators. Make posts a candidate on every chatbot interview update, so the
 * early snapshots (privacy step, first questions) arrive without a name. Those
 * are incomplete interviews: they stay out of the candidate list and of job
 * matching until the name arrives with a later update.
 */
export function hasCandidateName(candidate: Pick<Candidate, "lastName">): boolean {
  return candidate.lastName.trim() !== "";
}
