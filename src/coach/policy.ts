/**
 * Where each coach task may run, decided before any call is made.
 *
 * The policy comes from Firebase Remote Config (keys prefixed `poker_`); a missing, offline or malformed template falls back to
 * the defaults below. These rules are fixed in code and cannot be loosened remotely:
 * - a finished table hand is read locally first; its focus context goes to the cloud only after the
 *   player reviews the exact details and taps to send them;
 * - an imported hand history (your real hands, with real people at the table) is explained only on
 *   this device by Gemini Nano; one hand's focus context goes to the cloud only after the player
 *   reviews the exact details and taps to send them;
 * - the session review (totals only) goes to the cloud only after the player clicks for it.
 */

export type HybridMode = 'prefer_on_device' | 'only_on_device' | 'prefer_in_cloud' | 'only_in_cloud';

export type CoachTask = 'tableHand' | 'importedHand' | 'sessionReview';

/** Cloud models this project may call; anything else from Remote Config is ignored. */
export const ALLOWED_CLOUD_MODELS: readonly string[] = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];

export interface CoachPolicy {
  /** Master switch: off means every answer comes from the offline coach. */
  enabled: boolean;
  /** How hands played against the table agents are explained. */
  tableHandMode: HybridMode;
  /** Cloud model used for a hand only after the player taps to share its reviewed focus. */
  handCloudModel: string;
  /** How the session review runs once the player asked for it. */
  reviewMode: HybridMode;
  reviewCloudModel: string;
  /** Fewer saved hands than this and the review button stays off: there is not enough to review. */
  reviewMinHands: number;
  source: 'defaults' | 'remote_config';
}

export const DEFAULT_COACH_POLICY: CoachPolicy = {
  enabled: true,
  tableHandMode: 'prefer_on_device',
  handCloudModel: 'gemini-3.5-flash-lite',
  reviewMode: 'only_in_cloud',
  // This model is on the cloud allowlist and supports the structured JSON used by session reviews.
  reviewCloudModel: 'gemini-3.5-flash-lite',
  reviewMinHands: 10,
  source: 'defaults',
};

/** Remote Config parameter names and their default values, as strings. */
export const REMOTE_CONFIG_DEFAULTS: Readonly<Record<string, string>> = {
  poker_coach_enabled: 'true',
  poker_table_hand_mode: DEFAULT_COACH_POLICY.tableHandMode,
  poker_hand_cloud_model: DEFAULT_COACH_POLICY.handCloudModel,
  poker_review_mode: DEFAULT_COACH_POLICY.reviewMode,
  poker_review_cloud_model: DEFAULT_COACH_POLICY.reviewCloudModel,
  poker_review_min_hands: String(DEFAULT_COACH_POLICY.reviewMinHands),
};

const MODES: readonly HybridMode[] = ['prefer_on_device', 'only_on_device', 'prefer_in_cloud', 'only_in_cloud'];

const isMode = (value: string): value is HybridMode => (MODES as readonly string[]).includes(value);

function modeOr(raw: string | undefined, fallback: HybridMode): HybridMode {
  const value = raw?.trim() ?? '';
  return isMode(value) ? value : fallback;
}

function modelOr(raw: string | undefined, fallback: string): string {
  const value = raw?.trim() ?? '';
  return ALLOWED_CLOUD_MODELS.includes(value) ? value : fallback;
}

function wholeNumberOr(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw?.trim());
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

/** Reads raw Remote Config strings into a policy, keeping a default for every value it cannot use. */
export function policyFromRemoteValues(values: Readonly<Record<string, string | undefined>>): CoachPolicy {
  const enabled = values.poker_coach_enabled?.trim().toLowerCase();
  return {
    enabled: enabled === undefined || enabled === '' ? DEFAULT_COACH_POLICY.enabled : enabled !== 'false',
    tableHandMode: modeOr(values.poker_table_hand_mode, DEFAULT_COACH_POLICY.tableHandMode),
    handCloudModel: modelOr(values.poker_hand_cloud_model, DEFAULT_COACH_POLICY.handCloudModel),
    reviewMode: modeOr(values.poker_review_mode, DEFAULT_COACH_POLICY.reviewMode),
    reviewCloudModel: modelOr(values.poker_review_cloud_model, DEFAULT_COACH_POLICY.reviewCloudModel),
    reviewMinHands: wholeNumberOr(values.poker_review_min_hands, DEFAULT_COACH_POLICY.reviewMinHands, 1, 10_000),
    source: 'remote_config',
  };
}

export interface RouteInput {
  task: CoachTask;
  policy: CoachPolicy;
  /** Firebase AI Logic is initialised (a config exists and start-up did not fail). */
  aiReady: boolean;
  /** The native Prompt API exists, so an on-device-only route can run without Firebase. */
  localDeviceApi?: boolean;
  online: boolean;
  /** The player tapped to send this request (the session totals, or one imported hand's focus context) to the cloud. */
  consented: boolean;
}

export type Route =
  | { kind: 'model'; mode: HybridMode; cloudModel: string }
  | { kind: 'offline'; reason: OfflineReason };

export type OfflineReason = 'disabled' | 'notConfigured' | 'offline' | 'needsConsent';

const cloudIsAllowed = (mode: HybridMode): boolean => mode !== 'only_on_device';
const deviceIsAllowed = (mode: HybridMode): boolean => mode !== 'only_in_cloud';

/** Without a network a cloud attempt can only time out, so modes that allow the device keep only the device. */
function withoutNetwork(mode: HybridMode): HybridMode | null {
  return deviceIsAllowed(mode) ? 'only_on_device' : null;
}

/** Decides, before any call, which inference mode a task gets, or why it goes to the offline coach. */
export function resolveRoute(input: RouteInput): Route {
  const { task, policy } = input;
  if (!policy.enabled) return { kind: 'offline', reason: 'disabled' };
  if (!input.aiReady) {
    if (input.localDeviceApi === true) {
      if (task === 'tableHand' && deviceIsAllowed(policy.tableHandMode)) {
        return { kind: 'model', mode: 'only_on_device', cloudModel: policy.handCloudModel };
      }
      if (task === 'importedHand' && !input.consented) {
        return { kind: 'model', mode: 'only_on_device', cloudModel: policy.handCloudModel };
      }
      if (task === 'sessionReview' && policy.reviewMode === 'only_on_device') {
        return { kind: 'model', mode: 'only_on_device', cloudModel: policy.reviewCloudModel };
      }
    }
    if (task === 'sessionReview' && !input.consented && cloudIsAllowed(policy.reviewMode)) {
      return { kind: 'offline', reason: 'needsConsent' };
    }
    return { kind: 'offline', reason: 'notConfigured' };
  }

  if (task === 'importedHand') {
    // Real players' hands stay on the device, whatever the template says; only the player's tap sends one focus context.
    if (!input.consented) return { kind: 'model', mode: 'only_on_device', cloudModel: policy.handCloudModel };
    return input.online
      ? { kind: 'model', mode: 'only_in_cloud', cloudModel: policy.handCloudModel }
      : { kind: 'offline', reason: 'offline' };
  }

  if (task === 'sessionReview') {
    if (!input.consented && cloudIsAllowed(policy.reviewMode)) return { kind: 'offline', reason: 'needsConsent' };
    const mode = input.online ? policy.reviewMode : withoutNetwork(policy.reviewMode);
    return mode === null ? { kind: 'offline', reason: 'offline' } : { kind: 'model', mode, cloudModel: policy.reviewCloudModel };
  }

  if (task === 'tableHand') {
    const mode = input.online ? policy.tableHandMode : withoutNetwork(policy.tableHandMode);
    if (mode === null) return { kind: 'offline', reason: 'offline' };
    if (mode === 'only_on_device') return { kind: 'model', mode: 'only_on_device', cloudModel: policy.handCloudModel };
    if (!input.consented) {
      if (deviceIsAllowed(mode)) return { kind: 'model', mode: 'only_on_device', cloudModel: policy.handCloudModel };
      return { kind: 'offline', reason: 'needsConsent' };
    }
    // A tap on the cloud offer authorizes this one call and sends it directly to the cloud.
    return input.online
      ? { kind: 'model', mode: 'only_in_cloud', cloudModel: policy.handCloudModel }
      : { kind: 'offline', reason: 'offline' };
  }

  const mode = input.online ? policy.reviewMode : withoutNetwork(policy.reviewMode);
  return mode === null ? { kind: 'offline', reason: 'offline' } : { kind: 'model', mode, cloudModel: policy.reviewCloudModel };
}
