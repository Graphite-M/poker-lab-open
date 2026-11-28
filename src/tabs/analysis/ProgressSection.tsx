import { useEffect, useMemo, useState, type ReactElement } from 'react';
import {
  MIN_ANSWERS_PER_PERIOD,
  MIN_HANDS_PER_PERIOD,
  compareHands,
  comparePractice,
  sinceLastPlan,
  type LeakTrend,
  type TopicScore,
} from '../../analysis/progress';
import { coachRuntime } from '../../coach/runtime';
import type { HandRecord } from '../../game/record';
import { loadPracticeLog } from '../../storage/practiceLog';
import { loadStudyPlanTime } from '../../storage/studyPlanMarker';
import { DRILL_NAME, LEAK_TITLE, formatPercent, topicName } from '../../text/en';
import { TABLE } from '../../ui/primitives';

const perTen = (value: number): string => `${value.toFixed(1)} per 10 hands`;
const scoreText = (score: TopicScore): string =>
  score.answered === 0 ? '—' : `${formatPercent(score.correct / score.answered)} (${String(score.correct)} of ${String(score.answered)})`;
const handsWord = (count: number): string => (count === 1 ? '1 hand' : `${String(count)} hands`);

/** Better is fewer mistakes: green when the rate fell, red when it rose. */
const trendColour = (trend: LeakTrend): string =>
  trend.after < trend.before ? 'text-gain' : trend.after > trend.before ? 'text-loss' : 'text-chalk-soft';

function LeakRows({ leaks }: { leaks: readonly LeakTrend[] }): ReactElement {
  return (
    <>
      {leaks.map((trend) => (
        <tr key={trend.id} className={`${TABLE.row} align-top`}>
          <th scope="row" className={`${TABLE.cell} font-semibold text-chalk`}>
            {LEAK_TITLE[trend.id]}
          </th>
          <td className={`${TABLE.number} text-chalk-soft`}>{perTen(trend.before)}</td>
          <td className={`${TABLE.number} font-semibold ${trendColour(trend)}`}>{perTen(trend.after)}</td>
        </tr>
      ))}
    </>
  );
}

const NOTE = 'text-[14px] text-chalk-soft';

/**
 * The learner's own progress: earlier hands against the latest, Practice over time, and the time since the
 * last study plan. The stored log and plan time are read when it appears; the parent gives it a new key
 * when a plan is made.
 */
export function ProgressSection({ records }: { records: readonly HandRecord[] }): ReactElement {
  const [cloudPlanAt, setCloudPlanAt] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    coachRuntime
      .loadReviews(1)
      .then((rows) => {
        if (current) setCloudPlanAt(rows[0]?.createdAt ?? null);
      })
      .catch(() => {
        // Plans saved in the cloud only help to date the last one; the local time still works.
      });
    return () => {
      current = false;
    };
  }, []);

  const log = useMemo(() => loadPracticeLog(), []);
  const localPlanAt = useMemo(() => loadStudyPlanTime(), []);
  const planAt = localPlanAt === null ? cloudPlanAt : Math.max(localPlanAt, cloudPlanAt ?? localPlanAt);
  const hands = useMemo(() => compareHands(records), [records]);
  const practice = useMemo(() => comparePractice(log), [log]);
  const since = useMemo(() => sinceLastPlan(records, log, planAt), [records, log, planAt]);
  const compared = since?.hands.status === 'ready' ? since.hands : null;

  return (
    <div className="grid gap-6">
      {hands.status === 'needMore' ? (
        <p className={NOTE}>
          Progress needs {String(2 * MIN_HANDS_PER_PERIOD)} of your own hands; you have {String(hands.have)}, so {String(hands.more)} more. Demo hands do not count.
        </p>
      ) : (
        <table className={`${TABLE.table} max-w-[860px]`}>
          <thead>
            <tr>
              <th scope="col" className={TABLE.head}>
                Mistake
              </th>
              <th scope="col" className={TABLE.headNumber}>
                Earlier, {handsWord(hands.earlierHands)}
              </th>
              <th scope="col" className={TABLE.headNumber}>
                Latest, {handsWord(hands.latestHands)}
              </th>
            </tr>
          </thead>
          <tbody>
            {hands.leaks.length === 0 ? (
              <tr className={TABLE.row}>
                <td colSpan={3} className={`${TABLE.cell} text-chalk-soft`}>
                  No mistakes in your own hands.
                </td>
              </tr>
            ) : (
              <LeakRows leaks={hands.leaks} />
            )}
          </tbody>
        </table>
      )}

      {practice.status === 'needMore' ? (
        <p className={NOTE}>Practice over time needs {String(2 * MIN_ANSWERS_PER_PERIOD)} answers on one topic; {String(practice.more)} more.</p>
      ) : (
        <table className={`${TABLE.table} max-w-[860px]`}>
          <thead>
            <tr>
              <th scope="col" className={TABLE.head}>
                Practice topic
              </th>
              <th scope="col" className={TABLE.headNumber}>
                Earlier
              </th>
              <th scope="col" className={TABLE.headNumber}>
                Latest
              </th>
            </tr>
          </thead>
          <tbody>
            {practice.topics.map((topic) => {
              const better = topic.latest.correct * topic.earlier.answered > topic.earlier.correct * topic.latest.answered;
              const worse = topic.latest.correct * topic.earlier.answered < topic.earlier.correct * topic.latest.answered;
              return (
                <tr key={`${topic.drill}|${topic.bucket}`} className={`${TABLE.row} align-top`}>
                  <th scope="row" className={`${TABLE.cell} font-semibold text-chalk`}>
                    {DRILL_NAME[topic.drill]} · {topicName(topic.drill, topic.bucket)}
                  </th>
                  <td className={`${TABLE.number} text-chalk-soft`}>{scoreText(topic.earlier)}</td>
                  <td className={`${TABLE.number} font-semibold ${better ? 'text-gain' : worse ? 'text-loss' : 'text-chalk-soft'}`}>
                    {scoreText(topic.latest)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {since !== null && (
        <div data-since-plan="" className="max-w-[860px]">
          <h4 className="label mb-2">Since your last study plan</h4>
          {since.hands.status === 'noBaseline' && (
            <p className={NOTE}>
              Only {handsWord(since.hands.beforeHands)} of your own came before it; {String(since.hands.needed)} are needed to compare.
            </p>
          )}
          {since.hands.status === 'needMore' && (
            <p className={NOTE}>
              {handsWord(since.hands.sinceHands)} played; {String(since.hands.more)} more to compare.
            </p>
          )}
          {compared !== null && (
            <ul className="grid gap-1 text-[14px] text-chalk-soft">
              {compared.leaks.map((trend) => (
                <li key={trend.id}>
                  {LEAK_TITLE[trend.id]}: {perTen(trend.before)} before, <span className={`font-semibold ${trendColour(trend)}`}>{perTen(trend.after)}</span> since,
                  over {handsWord(compared.sinceHands)}.
                </li>
              ))}
            </ul>
          )}
          <p className={`mt-2 ${NOTE}`}>
            {since.practice.answered === 0 ? 'No Practice answers yet.' : `Practice since then: ${scoreText(since.practice)}.`}
          </p>
        </div>
      )}
    </div>
  );
}
