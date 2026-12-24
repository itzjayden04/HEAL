// Which part of the body the reason for the visit is about, read from the words staff typed. Display only: it lights up
// a picture. When the side is not in the words the picture lights both and says so, it never picks one.
export interface BodyArea { parts: string[]; side: "left" | "right" | "both" | "none"; label: string }

const RULES: { re: RegExp; parts: string[]; label: string; limb?: boolean; flank?: boolean }[] = [
  { re: /\b(head(ache)?|skull|scalp|face|facial|cheek|jaw|migraine|stroke)\b/i, parts: ["head", "hair"], label: "Head" },
  { re: /\b(throat|neck|tonsil\w*)\b/i, parts: ["neck"], label: "Throat" },
  { re: /\b(chest|breath\w*|asthma|cough\w*|pneumonia|copd|heart|cardiac|coronary|nstemi|stemi|lung|palpitation\w*)\b/i, parts: ["chest"], label: "Chest" },
  { re: /\b(abdom\w*|stomach|vomit\w*|diarrh\w*|bowel|append\w*|laparo\w*|gastr\w*)\b/i, parts: ["abs"], label: "Abdomen" },
  { re: /\b(pyelo\w*|kidneys?|renal|flank)\b/i, parts: ["obliques"], label: "Kidneys", flank: true },
  { re: /\bshoulder\b/i, parts: ["deltoids"], label: "Shoulder", limb: true },
  { re: /\barm\b/i, parts: ["deltoids", "biceps", "triceps", "forearm", "hands"], label: "Arm", limb: true },
  { re: /\bforearm\b/i, parts: ["forearm"], label: "Forearm", limb: true },
  { re: /\b(hand|wrist|finger)s?\b/i, parts: ["hands"], label: "Hand", limb: true },
  { re: /\b(leg|calf|shin)\b/i, parts: ["quadriceps", "adductors", "knees", "tibialis", "calves"], label: "Leg", limb: true },
  { re: /\b(thigh|hip)\b/i, parts: ["quadriceps", "adductors"], label: "Thigh", limb: true },
  { re: /\bknee\b/i, parts: ["knees"], label: "Knee", limb: true },
  { re: /\b(foot|feet|toe|ankle)s?\b/i, parts: ["feet", "ankles"], label: "Foot", limb: true },
];

export function bodyAreas(reason: string | null | undefined): BodyArea[] {
  const text = reason ?? "";
  const hits = RULES.filter((r) => r.re.test(text));
  const limb = hits.some((r) => r.limb);
  return hits.map((r) => {
    const word = text.match(r.re)![0];
    // "left arm", "right lower leg": the side has to stand just before the word for a limb.
    const near = text.match(new RegExp(`\\b(left|right)\\s+(?:\\w+\\s+)?${word}`, "i"))?.[1]?.toLowerCase();
    // For the trunk any side in the text counts ("lower quadrant" follows it), unless it belongs to a limb.
    const loose = !limb ? text.match(/\b(left|right)\b/i)?.[1]?.toLowerCase() : undefined;
    const side = (r.limb ? near : r.parts[0] === "abs" || r.flank ? near ?? loose : undefined) as "left" | "right" | undefined;
    return {
      parts: r.parts, side: side ?? (r.limb ? "both" : "none"),
      label: side ? `${side === "left" ? "Left" : "Right"} ${r.label.toLowerCase()}` : r.label,
    };
  });
}
