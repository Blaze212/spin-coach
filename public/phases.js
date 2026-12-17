export function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const PHASES = {
  warmup: {
    label: "Warm up", cadence: [80, 90], gear: [-3, 0],
    open: (gear, legs) => `Let's ride. Nice and easy to start, ${gear}. Light legs, ${legs}.`,
    next: "an easy one", ready: "Loosen the legs.",
  },
  endurance: {
    label: "Endurance", cadence: [85, 95], gear: [0, 1],
    open: (gear, legs) => `Settle in. ${capitalize(gear)}. Find a rhythm you can hold, ${legs}.`,
    next: "a steady one", ready: "Shake out the hands.",
  },
  climb: {
    label: "Climb", cadence: [60, 75], gear: [5, 8],
    open: (gear, legs) => `Here's your hill. ${capitalize(gear)}. Stay seated, heavy legs, ${legs}.`,
    next: "a climb", ready: "Start seated.",
  },
  tempo: {
    label: "Tempo", cadence: [95, 105], gear: [1, 3],
    open: (gear, legs) => `This one's quick. ${capitalize(gear)}. Hold ${legs} right to the end.`,
    next: "a fast one", ready: "Get the legs ready.",
  },
  sprint: {
    label: "Sprints", cadence: [100, 115], gear: [2, 4],
    open: (gear, legs) => `Sprint. Fast legs, ${gear}. Hold ${legs} and hang on.`,
    next: "sprints", ready: "Fast legs from the start.",
  },
  recovery: {
    label: "Recovery", cadence: [75, 85], gear: [-3, -1],
    open: (gear, legs) => `This one's your rest. ${capitalize(gear)}. Easy legs, ${legs}. Grab some water.`,
    next: "you get to rest", ready: "Nice work.",
  },
  cooldown: {
    label: "Cool down", cadence: [70, 80], gear: [-6, -2],
    open: (gear, legs) => `You made it. ${capitalize(gear)}. Let the legs roll, ${legs}.`,
    next: "the cool down", ready: "Almost home.",
  },
};
