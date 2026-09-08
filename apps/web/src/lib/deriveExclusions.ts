import type { Study } from "@egm/shared";
import type { Exclusion } from "../components/ProvenancePanel";

/** Studies excluded at screening (`screen.include === false`), reshaped for
 * `<ProvenancePanel>`. A study with no `screen` decision yet (still in flight) is not an
 * exclusion — it simply hasn't been screened. */
export function deriveExclusions(studies: Study[]): Exclusion[] {
  return studies
    .filter((s) => s.screen?.include === false)
    .map((s) => ({
      study_id: s.id,
      title: s.title,
      reason: s.screen?.reason ?? "excluded at screening",
    }));
}
