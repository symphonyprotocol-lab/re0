/**
 * The stored shape of the Rees' introduction videos, which can no longer be
 * made or played. Only the schema's kept tables (`ree_video`,
 * `video_export`) and the code that finishes work already started read it:
 * the rows, their types and their checks stay as they are.
 */

/** `ree_video.template`. */
export const VIDEO_TEMPLATES = ['product-demo', 'user-manual', 'course-intro', 'article-summary'] as const;
export type VideoTemplate = (typeof VIDEO_TEMPLATES)[number];
/** `video_export.template`: the types above and the older four-shot templates. */
export const VIDEO_EXPORT_TEMPLATES = [...VIDEO_TEMPLATES, 'editorial', 'blueprint', 'spotlight'] as const;

/** The layouts, tones and device actions a product demo's picture could have. */
export const DEMO_LAYOUTS = ['web-app', 'device', 'conversation', 'workflow'] as const;
export const DEMO_TONES = ['blue', 'teal', 'amber', 'violet'] as const;
export const DEMO_DEVICE_ACTIONS = ['scan', 'adjust', 'measure', 'inspect'] as const;

export interface DemoVisual {
  layout: (typeof DEMO_LAYOUTS)[number];
  tone: (typeof DEMO_TONES)[number];
  subject: string;
  deviceAction?: (typeof DEMO_DEVICE_ACTIONS)[number];
}

export interface DemoCue {
  text: string;
  /** Frame interval at 24 fps, end exclusive. */
  start: number;
  end: number;
}

/** What every narrated video has: its title, the three beat labels and the voiceover. */
interface NarratedStory {
  headline: string;
  summary: string;
  /** Short labels for the three beats after the opening. */
  steps: [string, string, string];
  cues: DemoCue[];
  /** An immutable private asset, replaced only by another successful generation. */
  audioId: string;
  playbackRate: number;
}

/** Product demo: what the product is, the input, the action, the live result. */
export interface ProductDemo extends NarratedStory {
  /** Absent on demos made before the other video types. */
  kind?: 'product-demo';
  /** Absent on demos made before the generated visual direction. */
  visual?: DemoVisual;
  exampleTitle: string;
  exampleText: string;
  result: string;
}

/** User manual: the device, setting it up, the main operation, one caution or fix. */
export interface ManualStory extends NarratedStory {
  kind: 'user-manual';
  subject: string;
  setup: string[];
  operation: { title: string; detail: string };
  caution: { title: string; text: string };
}

/** Course introduction: the promise, who it is for, the modules, what learners leave with. */
export interface CourseStory extends NarratedStory {
  kind: 'course-intro';
  course: string;
  badges: string[];
  audience: string[];
  modules: string[];
  outcomes: string[];
  cta: string;
}

/** Article summary: the thesis, three key points, one piece of evidence, the takeaway. */
export interface ArticleStory extends NarratedStory {
  kind: 'article-summary';
  source: string;
  points: string[];
  evidence: { figure: string; text: string };
  conclusion: string;
  further: string[];
}

export type VideoStory = ProductDemo | ManualStory | CourseStory | ArticleStory;

/** `ree_video.scenes`: the narrated story (`demo`), and the poster text saved with it. */
export interface VideoScenes {
  demo?: VideoStory;
  opening: { name: string; position: string };
  sources: { titles: string[] };
  answer: { question: string; answer: string };
  closing: { cta: string };
}
