"use client";
// Agent characters. Every agent in HEAL is Olive, the Sprout mascot: nobody can rename it or change its face
// (the other faces stay drawn here only so old saved values still render as Olive). Drawn as inline SVG so they stay crisp at any size and work in light and dark mode.
// They breathe and blink gently; both stop under prefers-reduced-motion.
import { useId } from "react";
import { cx } from "./ui";

// Sprout is HEAL's mascot: every chat and agent icon uses it unless someone picks another face for their own agent.
export const MASCOT = "sprout";
/** The one name every agent goes by, in every role. */
export const AGENT_NAME = "Olive";
export const BUDDIES = [
  { id: "sprout", label: "Sprout" }, { id: "robot", label: "Robot" }, { id: "cat", label: "Cat" }, { id: "bear", label: "Bear" }, { id: "bunny", label: "Bunny" },
  { id: "fox", label: "Fox" }, { id: "panda", label: "Panda" }, { id: "owl", label: "Owl" }, { id: "penguin", label: "Penguin" },
  { id: "frog", label: "Frog" }, { id: "chick", label: "Chick" },
] as const;
export type BuddyId = (typeof BUDDIES)[number]["id"];

const INK = "#1c1c1e";
const BLUSH = "#ff8fa3";

function Eyes({ y = 35, dx = 7, r = 2.7, color = INK }: { y?: number; dx?: number; r?: number; color?: string }) {
  return (
    <g className="buddy-blink">
      <circle cx={32 - dx} cy={y} r={r} fill={color} />
      <circle cx={32 + dx} cy={y} r={r} fill={color} />
      <circle cx={32 - dx + 0.9} cy={y - 0.9} r={r * 0.32} fill="#fff" />
      <circle cx={32 + dx + 0.9} cy={y - 0.9} r={r * 0.32} fill="#fff" />
    </g>
  );
}
const Blush = ({ y = 41, dx = 11 }: { y?: number; dx?: number }) => (
  <g opacity={0.55}><ellipse cx={32 - dx} cy={y} rx={3.2} ry={1.9} fill={BLUSH} /><ellipse cx={32 + dx} cy={y} rx={3.2} ry={1.9} fill={BLUSH} /></g>
);
const Smile = ({ y = 42, w = 3, color = INK }: { y?: number; w?: number; color?: string }) => (
  <path d={`M${32 - w} ${y} q${w} ${w * 0.9} ${w * 2} 0`} stroke={color} strokeWidth={1.7} fill="none" strokeLinecap="round" />
);

function Face({ id, uid }: { id: BuddyId; uid: string }) {
  switch (id) {
    case "sprout":
      return (<>
        <defs><linearGradient id={`sprout-${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6ee7a8" /><stop offset="1" stopColor="#16a874" /></linearGradient></defs>
        <ellipse cx="32" cy="59" rx="15" ry="2.4" fill="#000" opacity=".1" />
        <ellipse cx="11" cy="43" rx="3.2" ry="4.6" fill="#16a874" /><ellipse cx="53" cy="43" rx="3.2" ry="4.6" fill="#16a874" />
        <path d="M32 17 C47 17 54 28 54 40 C54 52 44 57.5 32 57.5 C20 57.5 10 52 10 40 C10 28 17 17 32 17 Z" fill={`url(#sprout-${uid})`} />
        <ellipse cx="22" cy="27" rx="6.5" ry="3.4" fill="#fff" opacity=".35" transform="rotate(-28 22 27)" />
        <g className="sprout-sway">
          <path d="M32 18 V11" stroke="#0f8f62" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M32 12 C26 4 18 6 19 11 C23 14.5 29 14 32 12 Z" fill="#86efac" />
          <path d="M32 11 C37 2 46 4 45.5 9.5 C41 13.5 35 13.5 32 11 Z" fill="#34d399" />
        </g>
        <g className="buddy-blink">
          <ellipse cx="25" cy="37" rx="3" ry="3.6" fill="#12302a" /><ellipse cx="39" cy="37" rx="3" ry="3.6" fill="#12302a" />
          <circle cx="26" cy="35.7" r="1.1" fill="#fff" /><circle cx="40" cy="35.7" r="1.1" fill="#fff" />
        </g>
        <g opacity=".75"><ellipse cx="19.5" cy="43" rx="3.4" ry="2" fill={BLUSH} /><ellipse cx="44.5" cy="43" rx="3.4" ry="2" fill={BLUSH} /></g>
        <path d="M29 43 q3 3.2 6 0" stroke="#12302a" strokeWidth="1.7" fill="none" strokeLinecap="round" />
      </>);
    case "robot":
      return (<>
        <line x1="32" y1="17" x2="32" y2="9" stroke="#6b8fd6" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="32" cy="8" r="3.4" fill="#ff6b6b" />
        <rect x="8" y="31" width="5" height="10" rx="2.5" fill="#6b8fd6" /><rect x="51" y="31" width="5" height="10" rx="2.5" fill="#6b8fd6" />
        <rect x="12" y="17" width="40" height="38" rx="13" fill="#9cc0ff" />
        <rect x="17" y="25" width="30" height="23" rx="9" fill="#1f2a44" />
        <g className="buddy-blink"><rect x="22" y="31" width="5" height="6" rx="2.5" fill="#7cf3ff" /><rect x="37" y="31" width="5" height="6" rx="2.5" fill="#7cf3ff" /></g>
        <Smile y={41} w={3.2} color="#7cf3ff" />
        <Blush y={51} dx={13} />
      </>);
    case "cat":
      return (<>
        <path d="M13 30 L16 9 L29 20 Z" fill="#ffb067" /><path d="M51 30 L48 9 L35 20 Z" fill="#ffb067" />
        <path d="M17 24 L18 14 L25 20 Z" fill="#ffd6e0" /><path d="M47 24 L46 14 L39 20 Z" fill="#ffd6e0" />
        <ellipse cx="32" cy="37" rx="21" ry="19" fill="#ffb067" />
        <Eyes /><Blush />
        <path d="M30.5 39.5 h3 l-1.5 1.8 z" fill="#ff7a90" />
        <path d="M29 42 q1.5 1.6 3 0 q1.5 1.6 3 0" stroke={INK} strokeWidth="1.5" fill="none" strokeLinecap="round" />
        <g stroke={INK} strokeWidth="1" strokeLinecap="round" opacity=".5"><path d="M12 38 h7 M12 42 l7 -1.5 M52 38 h-7 M52 42 l-7 -1.5" /></g>
      </>);
    case "bear":
      return (<>
        <circle cx="16" cy="20" r="7.5" fill="#c08a5b" /><circle cx="48" cy="20" r="7.5" fill="#c08a5b" />
        <circle cx="16" cy="20" r="4" fill="#e9b98d" /><circle cx="48" cy="20" r="4" fill="#e9b98d" />
        <circle cx="32" cy="36" r="20" fill="#c08a5b" />
        <ellipse cx="32" cy="43" rx="9" ry="7" fill="#f1d3b3" />
        <Eyes y={33} /><Blush y={40} dx={13} />
        <ellipse cx="32" cy="40" rx="2.8" ry="2" fill={INK} />
        <Smile y={44} w={2.4} />
      </>);
    case "bunny":
      return (<>
        <ellipse cx="24" cy="14" rx="5.5" ry="13" fill="#efe4ff" /><ellipse cx="40" cy="14" rx="5.5" ry="13" fill="#efe4ff" />
        <ellipse cx="24" cy="15" rx="2.6" ry="9" fill="#ffc6d6" /><ellipse cx="40" cy="15" rx="2.6" ry="9" fill="#ffc6d6" />
        <circle cx="32" cy="38" r="19" fill="#efe4ff" />
        <Eyes y={36} /><Blush y={42} />
        <ellipse cx="32" cy="41" rx="1.8" ry="1.3" fill="#ff7a90" />
        <path d="M29.5 43 q2.5 2 5 0" stroke={INK} strokeWidth="1.5" fill="none" strokeLinecap="round" />
        <rect x="30.6" y="44" width="2.8" height="2.6" rx=".6" fill="#fff" stroke={INK} strokeWidth=".6" />
      </>);
    case "fox":
      return (<>
        <path d="M11 31 L14 8 L28 21 Z" fill="#ff8a3d" /><path d="M53 31 L50 8 L36 21 Z" fill="#ff8a3d" />
        <path d="M15 25 L16 14 L23 20 Z" fill="#3a2a22" /><path d="M49 25 L48 14 L41 20 Z" fill="#3a2a22" />
        <ellipse cx="32" cy="37" rx="21" ry="19" fill="#ff8a3d" />
        <path d="M11 38 Q20 56 32 56 Q44 56 53 38 Q44 46 32 46 Q20 46 11 38 Z" fill="#fff4ea" />
        <Eyes y={34} /><Blush y={40} dx={13} />
        <ellipse cx="32" cy="44" rx="2.6" ry="1.9" fill={INK} />
        <Smile y={47} w={2.2} />
      </>);
    case "panda":
      return (<>
        <circle cx="15" cy="20" r="7" fill="#2b2b2e" /><circle cx="49" cy="20" r="7" fill="#2b2b2e" />
        <circle cx="32" cy="37" r="20" fill="#ffffff" stroke="#e1e1e6" strokeWidth="1" />
        <ellipse cx="24" cy="35" rx="5.5" ry="6.5" fill="#2b2b2e" transform="rotate(-20 24 35)" />
        <ellipse cx="40" cy="35" rx="5.5" ry="6.5" fill="#2b2b2e" transform="rotate(20 40 35)" />
        <Eyes y={35} dx={8} r={2.2} color="#ffffff" />
        <Blush y={43} dx={13} />
        <ellipse cx="32" cy="42" rx="2.6" ry="1.8" fill={INK} />
        <Smile y={45} w={2.2} />
      </>);
    case "owl":
      return (<>
        <path d="M14 24 L15 10 L25 19 Z" fill="#8b6fe8" /><path d="M50 24 L49 10 L39 19 Z" fill="#8b6fe8" />
        <ellipse cx="32" cy="37" rx="21" ry="20" fill="#a78bfa" />
        <path d="M18 48 Q32 60 46 48 Q40 56 32 56 Q24 56 18 48 Z" fill="#c4b5fd" />
        <circle cx="24" cy="33" r="7.5" fill="#fff" /><circle cx="40" cy="33" r="7.5" fill="#fff" />
        <Eyes y={33} dx={8} r={3.4} />
        <path d="M29.5 39 h5 l-2.5 4 z" fill="#ffa53d" />
        <Blush y={43} dx={14} />
      </>);
    case "penguin":
      return (<>
        <ellipse cx="32" cy="36" rx="21" ry="20" fill="#2f3b52" />
        <path d="M32 24 Q20 22 18 36 Q18 52 32 54 Q46 52 46 36 Q44 22 32 24 Z" fill="#ffffff" />
        <Eyes y={35} dx={6.5} /><Blush y={42} dx={10} />
        <path d="M28.5 40 q3.5 3.5 7 0 q-3.5 -1.4 -7 0 z" fill="#ffa53d" />
      </>);
    case "frog":
      return (<>
        <circle cx="21" cy="21" r="8" fill="#6fd08c" /><circle cx="43" cy="21" r="8" fill="#6fd08c" />
        <circle cx="21" cy="21" r="5" fill="#fff" /><circle cx="43" cy="21" r="5" fill="#fff" />
        <Eyes y={21} dx={11} r={2.6} />
        <ellipse cx="32" cy="39" rx="22" ry="16" fill="#6fd08c" />
        <path d="M22 41 q10 8 20 0" stroke={INK} strokeWidth="1.8" fill="none" strokeLinecap="round" />
        <Blush y={39} dx={15} />
        <circle cx="29" cy="35" r=".9" fill={INK} opacity=".5" /><circle cx="35" cy="35" r=".9" fill={INK} opacity=".5" />
      </>);
    case "chick":
      return (<>
        <path d="M30 18 q-2 -8 3 -10 q-1 5 2 9 z" fill="#ffc21a" />
        <circle cx="32" cy="37" r="20" fill="#ffd84d" />
        <Eyes y={34} /><Blush y={40} dx={12} />
        <path d="M28.5 39 h7 l-3.5 4.2 z" fill="#ff8a3d" />
        <path d="M12 42 q-4 -6 2 -9 M52 42 q4 -6 -2 -9" stroke="#f5b800" strokeWidth="3" fill="none" strokeLinecap="round" />
      </>);
  }
}

/** One character. `still` stops the idle breathing (for small or repeated places like lists). */
export function Buddy({ kind, size = 40, still = false, className = "", ring }: {
  kind: string; size?: number; still?: boolean; className?: string; ring?: boolean;
}) {
  void kind; // every agent is Olive: the face is always the Sprout mascot
  const id = MASCOT as BuddyId;
  const uid = useId().replace(/:/g, "");
  return (
    <span className={cx("relative inline-grid shrink-0 place-items-center rounded-full", ring && "bg-primary-soft ring-2 ring-primary/30", className)}
      style={{ width: size, height: size }}>
      <svg viewBox="0 0 64 64" width={ring ? size * 0.86 : size} height={ring ? size * 0.86 : size} aria-hidden className={still ? undefined : "buddy-bob"}>
        <Face id={id} uid={uid} />
      </svg>
    </span>
  );
}

/** HEAL's mascot on its own: the face of Chat and the default face of every agent. */
export function Mascot({ size = 32, still = false, className = "", ring }: { size?: number; still?: boolean; className?: string; ring?: boolean }) {
  return <Buddy kind={MASCOT} size={size} still={still} className={className} ring={ring} />;
}
