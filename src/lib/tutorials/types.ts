// Guided tutorials: short, checked lessons in the editor.
//
// A step is done when two things are true: the code passes the step's check
// (it compiles, and the compiled contract has what the step asked for, read
// from its ABI, so the check is objective rather than a text match), and the
// step's quick question is answered correctly. A deploy step is done when the
// deployment is confirmed on chain.

export interface Quiz {
  question: string;
  options: string[];
  /** Index of the right option. */
  answer: number;
  /** Shown once answered, right or wrong. */
  explain: string;
}

export type StepCheck =
  /** Compiles, and contract `contract` has these functions and events. */
  | { kind: "compile"; contract: string; functions?: string[]; events?: string[] }
  /** Deployed on chain (from the tutorial's deploy panel). */
  | { kind: "deploy"; contract: string };

export interface TutorialStep {
  id: string;
  title: string;
  /** Paragraphs. `backticks` render as code. */
  body: string[];
  /** One line: what to do in this step. */
  task: string;
  /** Code the step starts from; only the first step needs it (later steps
   *  carry the learner's own code forward). */
  starter?: string;
  /** Code that passes the check: "Show solution". */
  solution: string;
  check: StepCheck;
  hint?: string;
  quiz: Quiz;
}

export interface Tutorial {
  id: string;
  title: string;
  summary: string;
  level: "Beginner" | "Intermediate";
  minutes: number;
  /** What you'll have at the end. */
  outcome: string;
  steps: TutorialStep[];
}
