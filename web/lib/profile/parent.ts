// Fixed lists of the parent questionnaire (migration 0036). Shared by the server checks and the form.

/** Who the person is to the child ("Моя роль"). */
export const PARENT_RELATIONS = ["mother", "father", "guardian", "trustee", "legal_rep", "other_rep"] as const;
export type ParentRelation = (typeof PARENT_RELATIONS)[number];

/** What the family is looking for. At least one is asked for. */
export const FAMILY_GOALS = [
  "education", "tutor", "specialists", "rehabilitation", "socialization", "career", "employment", "independent_living", "family_support",
] as const;
export type FamilyGoal = (typeof FAMILY_GOALS)[number];

/** What the family is ready to take part in. Optional: "none of these" is a valid answer. */
export const FAMILY_OPPORTUNITIES = ["events", "experience_exchange", "communities", "volunteering", "initiatives", "mentoring"] as const;
export type FamilyOpportunity = (typeof FAMILY_OPPORTUNITIES)[number];

export const DISTRICT_MAX = 100;

/** Interface languages a parent can choose as preferred (the same list as lib/i18n `locales`). */
export const PARENT_LOCALES = ["ru", "uz", "uz-cyrl", "kaa", "ky", "kk", "en"] as const;

/** The illustrated figure shown in place of a photo: picked from the relation where it says a gender. */
export const relationGender = (r: string): "male" | "female" | null => (r === "mother" ? "female" : r === "father" ? "male" : null);
