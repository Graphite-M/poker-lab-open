/**
 * Hand models receive a compact focus context and never receive a raw hand history, player name, hand
 * ID, timestamp, plan answer, or finished-hand result. In an eligible river exercise, the model also
 * receives only the legal total-bet bounds and returns a proposed amount; the app checks and scores it.
 *
 * Where hand details may be read is decided before any call (`policy.ts`): a Play Table hand and an
 * imported hand stay on this device until the player reviews the exact focus and taps to send it;
 * a session review sends totals only, after a separate click.
 *
 * Gemini Nano and the cloud receive the same focus context and question IDs. The verifier accepts only
 * a question built from the current focus decision.
 */

/**
 * The subset of JSON Schema both back ends accept: Gemini's response schema in the cloud and Chrome's
 * response constraint on the device. A type alias rather than an interface, so it fits the SDK's
 * index-signature schema type without a cast.
 */
export type JsonSchema = {
  type: 'object' | 'string' | 'number';
  additionalProperties?: boolean;
  description?: string;
  enum?: string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

/** One structured answer the model must return. */
export interface ReplyFormat {
  /** For Gemini in the cloud (OpenAPI-style schema). */
  cloudSchema: JsonSchema;
  /** For Gemini Nano in Chrome: the same schema, closed to extra fields. */
  deviceConstraint: JsonSchema & { additionalProperties: false };
  /** Longest allowed length of every field, checked by the verifier. */
  limits: Readonly<Record<string, number>>;
  /** Fields that must be JSON integers. Their legal value ranges are checked against local facts. */
  integerFields: readonly string[];
  /** Require the parsed JSON object to contain exactly the declared fields. */
  exactFields?: boolean;
  /**
   * The prompt itself names every field and its length, so Gemini Nano is not also given the schema to
   * read (Chrome's `omitResponseConstraintInput`); its reply is still held to the schema.
   */
  promptNamesFields: boolean;
}

function replyFormat(
  fields: Readonly<Record<string, { description: string; limit?: number; type?: 'string' | 'number' }>>,
  promptNamesFields: boolean,
): ReplyFormat {
  const properties: Record<string, JsonSchema> = {};
  const limits: Record<string, number> = {};
  const integerFields: string[] = [];
  for (const [name, field] of Object.entries(fields)) {
    const type = field.type ?? 'string';
    properties[name] = { type, description: field.description };
    if (type === 'string') {
      if (field.limit === undefined) throw new Error(`The string reply field ${name} needs a length limit`);
      limits[name] = field.limit;
    } else {
      integerFields.push(name);
    }
  }
  const required = Object.keys(fields);
  return {
    cloudSchema: { type: 'object', properties, required },
    deviceConstraint: { type: 'object', properties, required, additionalProperties: false },
    limits,
    integerFields,
    promptNamesFields,
  };
}

/**
 * Bump when the hand prompt's template or reply format changes in a way its facts do not show,
 * so answers saved for the old prompt are no longer reused (`answerCache.ts`).
 */
export const HAND_PROMPT_VERSION = 13;

/** Both hand prompts end with the line that names the field and its length (`REPLY_LINE`). */
export const HAND_REPLY = replyFormat(
  {
    questionId: { description: 'One exact follow-up question ID from the allowed choices in the prompt. Do not write any other text.', limit: 32 },
  },
  true,
);

/** A hand reply schema restricted to the follow-up IDs built from this hand's decisions. */
export function handReplyForQuestionIds(questionIds: readonly string[]): ReplyFormat {
  if (questionIds.length === 0) return HAND_REPLY;

  const withEnum = (schema: JsonSchema): JsonSchema => {
    const questionId = schema.properties?.questionId;
    if (questionId === undefined) throw new Error('The hand reply schema has no questionId field');
    return {
      ...schema,
      properties: {
        ...schema.properties,
        questionId: { ...questionId, enum: [...questionIds] },
      },
    };
  };

  return {
    ...HAND_REPLY,
    cloudSchema: withEnum(HAND_REPLY.cloudSchema),
    deviceConstraint: { ...withEnum(HAND_REPLY.deviceConstraint), additionalProperties: false },
  };
}

/** A generated river-price follow-up: Gemini chooses an integer amount, never the poker answer. */
export function handReplyForRiverPrice(questionId: string): ReplyFormat {
  const format = replyFormat(
    {
      questionId: { description: 'The exact river-price follow-up ID given in the prompt.', limit: 32 },
      betChips: {
        type: 'number',
        description: 'A whole-number bet from one of the allowed intervals in the task.',
      },
    },
    true,
  );
  const withQuestionEnum = (schema: JsonSchema): JsonSchema => ({
    ...schema,
    properties: {
      ...schema.properties,
      questionId: { type: 'string', description: 'The exact river-price follow-up ID given in the prompt.', enum: [questionId] },
    },
  });
  return {
    ...format,
    cloudSchema: withQuestionEnum(format.cloudSchema),
    deviceConstraint: { ...withQuestionEnum(format.deviceConstraint), additionalProperties: false },
    exactFields: true,
  };
}

export const REVIEW_REPLY = replyFormat(
  {
    summary: { description: 'Two sentences on the biggest pattern across the hands.', limit: 420 },
    step1: { description: 'First study step: a Practice drill, why, with the real count; at most two sentences and 50 words.', limit: 440 },
    step2: { description: 'Second study step: a Practice drill, why, with the real count; at most two sentences and 50 words.', limit: 440 },
    step3: { description: 'Third study step: a Practice drill, why, with the real count; at most two sentences and 50 words.', limit: 440 },
  },
  false,
);

/** Rules for every prompt: plain English, no names, and how a chance to win is compared. */
const PLAIN_RULES = [
  'Use plain English for a beginner: say "chance to win", "call price" and "chips". No poker jargon or abbreviations such as BB, VPIP, GTO, EV, equity, c-bet or 3-bet.',
  'Never name a player. The opponents at the table are called agents.',
  'Each chance to win says which hands it is measured against; name them when you use it. Compare a chance with the call price only as the facts do, and when the facts say why the plan does not follow that comparison, give that reason. Never advise a call only because a chance beats the call price.',
];

/** Rules for the study plan, which quotes real counts. */
const SHARED_RULES = [
  'Use only the facts given. Copy every number and card exactly as written in the facts and never calculate a new number.',
  'Write cards with suit symbols, for example K♠ or 10♥.',
  ...PLAIN_RULES,
];

/** What the take may not hold: the card above it already shows every number and card. */
export const HAND_SYSTEM_INSTRUCTION = [
  'You are a poker learning coach for beginners. The facts describe one finished no-limit hold\'em hand. Amounts are in chips.',
  'Choose one useful follow-up question ID from the supplied list. Every listed question is about the same focus decision. The app writes and scores it from the recorded facts and its own poker rules.',
  'Do not invent an ID or write an explanation, advice, cards, numbers, or any other text.',
].join('\n');

/** The same rules for Gemini Nano, in fewer words. */
export const DEVICE_HAND_SYSTEM_INSTRUCTION = [
  "You help a poker beginner study one finished no-limit hold'em hand.",
  'Choose the most useful follow-up question ID from the allowed choices. Every choice is about the same focus decision.',
  'The app writes and grades the question from the hand facts and its poker rules. Return only the exact ID, without explanation or advice.',
].join('\n');

/** A model-authored river-price drill. The model supplies only a proposed legal price, never the solution. */
export const HAND_RIVER_PRICE_SYSTEM_INSTRUCTION = [
  'You help a poker beginner study one finished no-limit hold\'em hand.',
  'Create a new river-price question by proposing a different legal whole-chip total bet in the allowed range.',
  'Do not choose the answer, estimate odds, calculate a value, or reveal whether to call or fold. Poker Lab validates the amount and calculates the answer locally.',
  'Return only the exact JSON fields requested.',
].join('\n');

/** Gemini Nano's shorter instructions for authoring a river-price amount. */
export const DEVICE_HAND_RIVER_PRICE_SYSTEM_INSTRUCTION = [
  'Create a new river-price question by proposing a different legal whole-chip total bet in the allowed range.',
  'Do not choose call or fold or calculate the answer. Poker Lab checks the amount and calculates the answer locally.',
  'Return only the requested JSON fields.',
].join('\n');

export const REVIEW_SYSTEM_INSTRUCTION = [
  'You are a calm, friendly poker coach for beginners. You turn practice statistics into a short study plan.',
  ...SHARED_RULES,
  'The facts are totals from many practice hands. Do not invent hands, cards or numbers.',
].join('\n');

function bulletList(lines: readonly string[]): string {
  return lines.map((line) => `- ${line}`).join('\n');
}

/** The model selects a verified follow-up; the app writes and grades it. */
export interface RiverPricePromptBounds {
  questionId: string;
  minBetChips: number;
  maxBetChips: number;
  betRanges: readonly { minChips: number; maxChips: number }[];
}

function riverPriceRangeText(ranges: RiverPricePromptBounds['betRanges']): string {
  return ranges.map(({ minChips, maxChips }) => minChips === maxChips ? String(minChips) : `${String(minChips)}–${String(maxChips)}`).join(', ');
}

export function riverPriceTask(bounds: RiverPricePromptBounds): string[] {
  return [
    `Create the follow-up ${bounds.questionId} with a new total river bet size.`,
    `Choose a whole-number total river bet from these legal alternatives (chips): ${riverPriceRangeText(bounds.betRanges)}.`,
    'The recorded bet is not an available choice.',
    'Keep the same one-opponent range. Do not choose call or fold and do not calculate, reveal, or guess the answer; Poker Lab checks the bet and calculates the answer locally.',
    `Reply as JSON with exactly two fields: "questionId" set to "${bounds.questionId}" and "betChips" set to the proposed whole-number total bet.`,
  ];
}

export function handPrompt(
  lines: readonly string[],
  firstQuestionId: string,
  choices: readonly string[],
  riverPrice?: RiverPricePromptBounds | null,
): string {
  if (riverPrice !== undefined && riverPrice !== null) {
    return ['FOCUS CONTEXT', bulletList(lines), '', 'TASK', ...riverPriceTask(riverPrice)].join('\n');
  }
  return [
    'FOCUS CONTEXT',
    bulletList(lines),
    '',
    'TASK',
    `The first check is ${firstQuestionId}. Choose one different follow-up ID from this list. All choices concern this same focus decision. Prefer a useful question that does not repeat the first check.`,
    ...choices,
    'Reply as JSON with exactly one field, "questionId", whose value is one listed ID.',
  ].join('\n');
}

/** Gemini Nano's prompt for one hand. */
export function deviceHandPrompt(
  lines: readonly string[],
  firstQuestionId: string,
  choices: readonly string[],
  riverPrice?: RiverPricePromptBounds | null,
): string {
  if (riverPrice !== undefined && riverPrice !== null) {
    return ['FOCUS CONTEXT', bulletList(lines), '', 'TASK', ...riverPriceTask(riverPrice)].join('\n');
  }
  return [
    'FOCUS CONTEXT',
    bulletList(lines),
    '',
    'TASK',
    `First check: ${firstQuestionId}. Pick a different question about this same focus decision. Prefer a useful question that does not repeat the first check.`,
    'MENU',
    ...choices,
    'Return JSON with exactly one field, "questionId", set to one listed ID. No other text.',
  ].join('\n');
}

/** The full prompt for the session review. */
export function reviewPrompt(lines: readonly string[]): string {
  return [
    'FACTS',
    bulletList(lines),
    '',
    'TASK',
    'Write a short study plan for a beginner. The summary (two sentences) names the biggest pattern across the hands: where the mistakes happen (a seat or a round), with which kind of starting hand, and the "Linked" line when there is one; then what that says about the player. Do not just repeat the totals.',
    'Then three study steps, most useful first. Each step names a Practice drill exactly as written in the facts and its topic when given, says how many times the mistake happened and where (the counts in the facts), gives the Practice record for that topic, and says what to practise in plain words. With fewer than three leaks, the other steps each name another drill from "Practice drills in the app".',
    'For a topic with 0 answers, say the player has not practised it yet. Give a score only once there are recorded answers.',
    'Never write labels such as "Leak 1" or "Step 2". The chips in the facts are the results of whole hands or seats, not the cost of a mistake: never say a mistake lost or cost them.',
    'Reply as JSON with "summary", "step1", "step2" and "step3". Keep each step to at most two sentences and 50 words.',
  ].join('\n');
}
