// The rules of the game. No camera code in here, only maths and decisions.

// MediaPipe gives every body point a number. Each list is [left side, right side].
const JOINTS = {
  shoulder: [11, 12],
  elbow: [13, 14],
  wrist: [15, 16],
  hip: [23, 24],
  knee: [25, 26],
  ankle: [27, 28],
};

// up:   the angle counts as "straight" at or above this
// deep: you have to bend to this angle or lower for a clean rep
// body: how your back should be, so curls can't be passed off as pushups
export const EXERCISES = {
  pushup: {
    name: "Pushups", joints: ["shoulder", "elbow", "wrist"],
    up: 150, deep: 95, body: "flat", points: 10,
    setup: "Put your device on the floor with the side of your body facing the camera. Get your hands and hips in the shot.",
    position: "Get into a pushup with your arms straight, then hold still",
    tooHigh: "Go lower", notLocked: "Lock your arms out",
  },
  squat: {
    name: "Squats", joints: ["hip", "knee", "ankle"],
    up: 160, deep: 100, body: "upright", points: 8,
    setup: "Stand side-on, far enough back that the camera sees your feet.",
    position: "Stand up straight with your feet in the shot, then hold still",
    tooHigh: "Go lower", notLocked: "Stand all the way up",
  },
  curl: {
    name: "Curls", joints: ["shoulder", "elbow", "wrist"],
    up: 145, deep: 60, body: "upright", points: 5,
    setup: "Stand turned a little to the side with your whole arm in the shot.",
    position: "Let your arm hang straight, then hold still",
    tooHigh: "Bring it all the way up", notLocked: "Straighten your arm",
  },
};

// The angle at b, in degrees. Straight is about 180.
export function getAngle(a, b, c) {
  const toA = Math.atan2(a.y - b.y, a.x - b.x);
  const toC = Math.atan2(c.y - b.y, c.x - b.x);
  let degrees = Math.abs(toA - toC) * 180 / Math.PI;
  if (degrees > 180) degrees = 360 - degrees;
  return degrees;
}

// Looks at one frame and says what the judge needs to know about it.
// body is the list of points from MediaPipe, each one from 0 to 1.
export function readBody(body, exercise, width, height) {
  const seen = (i) => body[i].visibility ?? 1;
  const pixel = (i) => ({ x: body[i].x * width, y: body[i].y * height });

  // Use whichever side the camera sees better
  const clarity = (side) => Math.min(...exercise.joints.map((j) => seen(JOINTS[j][side])));
  const side = clarity(0) >= clarity(1) ? 0 : 1;
  const points = exercise.joints.map((j) => JOINTS[j][side]);
  if (clarity(side) < 0.5) return { visible: false, inPosition: false, points };

  const shoulder = JOINTS.shoulder[side], hip = JOINTS.hip[side];
  const hipSeen = seen(hip) >= 0.5;
  const across = Math.abs(pixel(shoulder).x - pixel(hip).x);
  const down = Math.abs(pixel(shoulder).y - pixel(hip).y);
  const inPosition = exercise.body === "flat"
    ? hipSeen && across > down
    : !hipSeen || down > across;

  return { visible: true, inPosition, points, angle: getAngle(...points.map(pixel)) };
}

// Camera angles jump around. This drops one-frame spikes, then smooths what's left.
export class Smoother {
  constructor() { this.recent = []; this.value = null; this.time = 0; }
  add(angle, time) {
    this.recent.push(angle);
    if (this.recent.length > 3) this.recent.shift();
    const middle = [...this.recent].sort((a, b) => a - b)[Math.floor(this.recent.length / 2)];
    if (this.value === null) this.value = middle;
    else this.value += (middle - this.value) * (1 - Math.exp(-(time - this.time) / 60));
    this.time = time;
    return this.value;
  }
}

// Watches the angle and decides: clean rep, NO REP, or nothing yet.
export class Judge {
  constructor(exercise) { this.exercise = exercise; this.reset(); }

  reset() { this.moving = false; this.low = 180; this.high = 0; this.startedAt = 0; }

  update(angle, time) {
    const { up, deep, tooHigh, notLocked } = this.exercise;

    // Waiting at the top for the next rep to start
    if (!this.moving) {
      if (angle < up - 12) {
        this.moving = true;
        this.startedAt = time;
        this.low = this.high = angle;
      }
      return null;
    }

    // Remember the lowest point, and how high they've come back up since
    if (angle <= this.low) this.low = this.high = angle;
    else this.high = Math.max(this.high, angle);

    // Back at the top, so the rep is over. Was it deep enough?
    if (angle >= up) {
      const { low } = this;
      const quick = time - this.startedAt < 350;
      this.reset();
      if (quick) return null;                        // camera glitch, nobody moves that fast
      if (low <= deep) return { clean: true, low };
      if (low < up - 20) return { clean: false, reason: tooHigh };
      return null;                                   // only a small wobble
    }

    // Went deep, came most of the way up, then dropped again without locking out
    if (this.low <= deep && this.high > deep + 25 && angle < this.high - 20) {
      this.low = this.high = angle;
      this.startedAt = time;
      return { clean: false, reason: notLocked };
    }
    return null;
  }
}

// Extra points for going really deep, and for 5 or more clean reps in a row
export function scoreRep(exercise, low, streak) {
  let points = exercise.points;
  if (low <= exercise.deep - 15) points += 3;
  if (streak >= 5) points += 5;
  return points;
}

export const RANKS = [
  { name: "Bronze", from: 0, color: "#c77b43" },
  { name: "Silver", from: 200, color: "#b9c3cd" },
  { name: "Gold", from: 600, color: "#f2b90f" },
  { name: "Platinum", from: 1400, color: "#4fc1b0" },
  { name: "Diamond", from: 3000, color: "#6aa5ff" },
];

export function getRank(points) {
  let i = RANKS.length - 1;
  while (points < RANKS[i].from) i--;
  const next = RANKS[i + 1];
  return {
    ...RANKS[i],
    next,
    progress: next ? (points - RANKS[i].from) / (next.from - RANKS[i].from) : 1,
  };
}
