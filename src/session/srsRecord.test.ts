// @vitest-environment node
// SRS tuning spec §3.1 (Hard until produced), §3.2 (his slow line at the rating sites) and §4 (what every log keeps).
import { describe, expect, it } from 'vitest';
import { Rating, State } from 'ts-fsrs';
import { addReviewLog, getCard, getRecording, keepRecording, listRecordings, logsSince, putCards, putWords } from '../store/repo';
import { seededKnownCard } from '../srs/scheduler';
import { freshDb, makeWord, markProduced } from '../test/fixtures';
import { beginNewWord, isProduced, lessonSlowLines, recordHear, recordMeaning, recordRecognition, recordUnderstand, recordUse, recordWriting, recordWrittenMeaning } from './record';
import { recordSayTake, recordSentenceTake, reviewTake } from './say';
import { canAskRung } from '../ladder/rungs';

type Db = Awaited<ReturnType<typeof freshDb>>;
const day1 = new Date(2026, 9, 13, 9);
const day4 = new Date(2026, 9, 16, 9);
const take = { blob: new Blob(['x']), mime: 'audio/mp4', durationSec: 1 };
const lastLog = async (db: Db) => (await logsSince(db, 0)).sort((a, b) => a.at - b.at || (a.id ?? 0) - (b.id ?? 0)).at(-1)!;

describe('produced (spec §3.1)', () => {
  it('a passed write, Say or 说一句 card makes a word produced; an unpassed one does not', async () => {
    const db = await freshDb();
    expect(await isProduced(db, 'b:大')).toBe(false);
    await recordWriting(db, 'b:大', 0, day1); // written once: not yet passed
    expect(await isProduced(db, 'b:大')).toBe(false);
    for (const kind of ['write', 'say', 'sentence'] as const) {
      const db2 = await freshDb();
      await putCards(db2, [{ id: `b:大:${kind}`, wordId: 'b:大', kind, fsrs: seededKnownCard(day1), passed: day1.getTime() }]);
      expect(await isProduced(db2, 'b:大')).toBe(true);
    }
  });
});

describe('a read-only word is produced by its in-context pass (read-only proof, 2026-12-06)', () => {
  // a word his course never has him write has no write card, so before this only a Say or 说一句 take the parent confirmed
  // could stop its right reading taps rating Hard
  const passedCard = (wordId: string, kind: 'meaning' | 'understand' | 'recognise') =>
    ({ id: `${wordId}:${kind}`, wordId, kind, fsrs: seededKnownCard(day1), passed: day1.getTime() });
  const inSentence = [{ text: '我看见一只虫在叶子上。', pinyin: 'x' }];
  const readOnly = makeWord('虫', { writeable: false, sentences: inSentence });
  it('a passed Use card makes it produced, no parent check needed', async () => {
    const db = await freshDb();
    expect(canAskRung(readOnly, 'use')).toBe(true);
    await putWords(db, [readOnly]);
    await putCards(db, [passedCard('b:虫', 'recognise')]);
    expect(await isProduced(db, 'b:虫')).toBe(false); // reading alone is still a tap
    await putCards(db, [passedCard('b:虫', 'meaning')]);
    expect(await isProduced(db, 'b:虫')).toBe(true);
  });
  it("one it can't ask Use of: a passed Understand card makes it produced", async () => {
    const db = await freshDb();
    const noUse = makeWord('㐀', { writeable: false });
    expect(canAskRung(noUse, 'use')).toBe(false);
    await putWords(db, [noUse]);
    await putCards(db, [passedCard('b:㐀', 'understand')]);
    expect(await isProduced(db, 'b:㐀')).toBe(true);
  });
  it('one it can ask Use of: an Understand pass alone is not enough (hearing is not reading)', async () => {
    const db = await freshDb();
    await putWords(db, [readOnly]);
    await putCards(db, [passedCard('b:虫', 'understand')]);
    expect(await isProduced(db, 'b:虫')).toBe(false);
  });
  it('a word he writes still needs a write, Say or 说一句 pass', async () => {
    const db = await freshDb();
    await putWords(db, [makeWord('虫', { writeable: true, sentences: inSentence })]);
    await putCards(db, [passedCard('b:虫', 'meaning'), passedCard('b:虫', 'understand')]);
    expect(await isProduced(db, 'b:虫')).toBe(false);
  });
  it('a character with a write card is not read-only, even if its course no longer lists it', async () => {
    const db = await freshDb();
    await putWords(db, [readOnly]);
    await putCards(db, [passedCard('b:虫', 'meaning'), { id: 'b:虫:write', wordId: 'b:虫', kind: 'write', fsrs: seededKnownCard(day1) }]);
    expect(await isProduced(db, 'b:虫')).toBe(false);
  });
  it('his next right reading tap on it is Good', async () => {
    const db = await freshDb();
    await putWords(db, [readOnly]);
    await putCards(db, [passedCard('b:虫', 'meaning')]);
    await recordRecognition(db, 'b:虫', { correct: true, responseMs: 1500 }, day4);
    expect((await lastLog(db)).rating).toBe(Rating.Good);
  });
});

describe('Hard until produced, at every tap rating site (spec §3.1)', () => {
  const sites = {
    recognise: (db: Db) => recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, day1),
    meaning: (db: Db) => recordMeaning(db, 'b:大', { correct: true, responseMs: 1500 }, day1),
    hear: (db: Db) => recordHear(db, 'b:大', { correct: true, responseMs: 1500 }, day1),
    understand: (db: Db) => recordUnderstand(db, 'b:大', { correct: true, responseMs: 5500 }, day1),
    use: (db: Db) => recordUse(db, 'b:大', true, day1, 10_500),
    newWord: (db: Db) => beginNewWord(db, makeWord('大', { meaning: 'big' }), 'hear', { correct: true, responseMs: 1500 }, day1),
  };
  for (const [site, answer] of Object.entries(sites)) {
    it(`${site}: a right answer is Hard before a production pass`, async () => {
      const db = await freshDb();
      await answer(db);
      expect((await lastLog(db)).rating).toBe(Rating.Hard);
    });
    it(`${site}: Good once the word is produced`, async () => {
      const db = await freshDb();
      await markProduced(db, 'b:大');
      await answer(db);
      expect((await lastLog(db)).rating).toBe(Rating.Good);
    });
  }
  it('a write that passes mid-lesson makes his next tap on the word Good, the same lesson', async () => {
    const db = await freshDb();
    await recordWriting(db, 'b:大', 0, day1);
    await recordWriting(db, 'b:大', 0, day4); // two right days: the write card passes
    expect((await getCard(db, 'b:大:write'))!.passed).toBeDefined();
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, new Date(day4.getTime() + 60_000));
    expect((await lastLog(db)).rating).toBe(Rating.Good);
  });
  it('a Learning card answered right (not produced, not slow) is Good, so it graduates (final review C1)', async () => {
    const db = await freshDb();
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, day1); // New: Hard
    expect((await lastLog(db)).rating).toBe(Rating.Hard);
    expect((await getCard(db, 'b:大:recognise'))!.fsrs.state).toBe(State.Learning);
    const day2 = new Date(2026, 9, 14, 9);
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, day2);
    expect(await lastLog(db)).toMatchObject({ rating: Rating.Good, state: State.Learning });
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, new Date(2026, 9, 15, 9));
    expect((await getCard(db, 'b:大:recognise'))!.fsrs.state).toBe(State.Review);
  });
  it('a Review card, not produced, is still Hard', async () => {
    const db = await freshDb();
    await putCards(db, [{ id: 'b:大:recognise', wordId: 'b:大', kind: 'recognise', fsrs: seededKnownCard(day1, 3) }]);
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, day4);
    expect(await lastLog(db)).toMatchObject({ rating: Rating.Hard, state: State.Review });
  });
  it('a wrong answer is Again either way', async () => {
    const db = await freshDb();
    await markProduced(db, 'b:大');
    await recordRecognition(db, 'b:大', { correct: false, responseMs: 1500 }, day1);
    expect((await lastLog(db)).rating).toBe(Rating.Again);
  });
  it('the 组词 credit from 写一写 is production itself: Good with no prior pass', async () => {
    const db = await freshDb();
    await recordWrittenMeaning(db, 'b:大', true, day1);
    expect((await lastLog(db)).rating).toBe(Rating.Good);
  });
});

describe('his slow line at the rating sites (spec §3.2)', () => {
  it('lessonSlowLines reads them from his logs once (10 hear answers at 2.5 s: 5 s; the rest stay at 6 s)', async () => {
    const db = await freshDb();
    for (let i = 0; i < 10; i++) await addReviewLog(db, { cardId: 'b:大:hear', wordId: 'b:大', kind: 'hear', at: day1.getTime() + i, rating: Rating.Good, correct: true, responseMs: 2500 });
    expect(await lessonSlowLines(db)).toEqual({ recognise: 6000, meaning: 6000, hear: 5000, understand: 6000 });
  });

  it('lessonSlowLines reads only the last 120 days (older answers are ignored)', async () => {
    const db = await freshDb();
    const at = (daysAgo: number) => day1.getTime() - daysAgo * 86_400_000;
    for (let i = 0; i < 10; i++) await addReviewLog(db, { cardId: 'b:大:hear', wordId: 'b:大', kind: 'hear', at: at(121) + i, rating: Rating.Good, correct: true, responseMs: 2500 });
    expect((await lessonSlowLines(db, day1)).hear).toBe(6000); // all older than 120 days
    for (let i = 0; i < 10; i++) await addReviewLog(db, { cardId: 'b:大:hear', wordId: 'b:大', kind: 'hear', at: at(119) + i, rating: Rating.Good, correct: true, responseMs: 1500 });
    expect((await lessonSlowLines(db, day1)).hear).toBe(3000);
  });
  it('lessonSlowLines falls back to the 6 s default when the read fails', async () => {
    const db = await freshDb();
    const broken = { getAllFromIndex: () => Promise.reject(new Error('IndexedDB')) } as unknown as typeof db;
    expect(await lessonSlowLines(broken, day1)).toEqual({});
  });

  it('a right answer over his line is Hard even when produced; under it, Good', async () => {
    const db = await freshDb();
    await markProduced(db, 'b:大');
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 3600, slow: { recognise: 3500 } }, day1);
    expect((await lastLog(db)).rating).toBe(Rating.Hard);
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 7000, slow: { recognise: 8000 } }, day4);
    expect((await lastLog(db)).rating).toBe(Rating.Good); // over the old 6 s, under his line
  });
  it('each kind uses its own line, after listening or reading time comes off', async () => {
    const db = await freshDb();
    await markProduced(db, 'b:大');
    await recordUnderstand(db, 'b:大', { correct: true, responseMs: 4000 + 3000, slow: { understand: 2900, recognise: 9000 } }, day1);
    expect((await lastLog(db)).rating).toBe(Rating.Hard);
    await recordUse(db, 'b:大', true, day1, 9000 + 2000, { meaning: 2500 });
    expect((await lastLog(db)).rating).toBe(Rating.Good);
  });
  it('the log keeps the real time, never the slow lines', async () => {
    const db = await freshDb();
    await recordHear(db, 'b:大', { correct: true, responseMs: 2100, slow: { hear: 5000 } }, day1);
    const l = await lastLog(db);
    expect(l.responseMs).toBe(2100);
    expect(l).not.toHaveProperty('slow');
  });
});

describe('every rating path logs the card before the review (spec §4)', () => {
  const second = async (db: Db, at: Date) => {
    const l = await lastLog(db);
    expect(l.at).toBe(at.getTime());
    return l;
  };
  it('a first answer: New, 0 days, interval 0', async () => {
    const db = await freshDb();
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, day1);
    expect(await lastLog(db)).toMatchObject({ state: State.New, elapsedDays: 0, scheduledDays: 0 });
  });
  it('a known card three days on: Review, 3 days, the interval it was on', async () => {
    const db = await freshDb();
    await putCards(db, [{ id: 'b:大:recognise', wordId: 'b:大', kind: 'recognise', fsrs: seededKnownCard(day1, 3) }]);
    await recordRecognition(db, 'b:大', { correct: true, responseMs: 1500 }, day4);
    expect(await second(db, day4)).toMatchObject({ state: State.Review, elapsedDays: 3, scheduledDays: 3 });
  });
  for (const [path, run] of Object.entries({
    meaning: (db: Db, at: Date) => recordMeaning(db, 'b:大', { correct: true, responseMs: 1500 }, at),
    use: (db: Db, at: Date) => recordUse(db, 'b:大', true, at, 9000),
    writtenMeaning: (db: Db, at: Date) => recordWrittenMeaning(db, 'b:大', true, at),
    hear: (db: Db, at: Date) => recordHear(db, 'b:大', { correct: true, responseMs: 1500 }, at),
    understand: (db: Db, at: Date) => recordUnderstand(db, 'b:大', { correct: true, responseMs: 5000 }, at),
    write: (db: Db, at: Date) => recordWriting(db, 'b:大', 0, at),
  })) {
    it(`${path}: the second review three days later logs the gap and the state`, async () => {
      const db = await freshDb();
      await run(db, day1);
      const card = (await getCard(db, `b:大:${path === 'write' ? 'write' : path === 'hear' || path === 'understand' ? path : 'meaning'}`))!;
      await run(db, day4);
      expect(await second(db, day4)).toMatchObject({ state: card.fsrs.state, elapsedDays: 3, scheduledDays: card.fsrs.scheduled_days });
    });
  }
  it('an old take with no cardBefore settles to a log without state, elapsedDays or scheduledDays, and does not throw', async () => {
    const db = await freshDb();
    await keepRecording(db, { id: 'old1', createdAt: day1.getTime(), prompt: { kind: 'say', wordId: 'b:大' }, ...take });
    await expect(reviewTake(db, 'old1', 'ok', day4)).resolves.toBeUndefined();
    const l = await lastLog(db);
    expect(l).toMatchObject({ kind: 'say', rating: Rating.Good, correct: true });
    for (const k of ['state', 'elapsedDays', 'scheduledDays']) expect(k in l).toBe(false);
  });
  it('Say and 说一句: the verdict logs the card as it was when he recorded (settleTake)', async () => {
    const db = await freshDb();
    await putWords(db, [makeWord('大')]);
    await putCards(db, [{ id: 'b:大:say', wordId: 'b:大', kind: 'say', fsrs: seededKnownCard(day1, 3) }]);
    await recordSayTake(db, 'b:大', take, day4);
    await recordSentenceTake(db, 'b:大', take, day4);
    const recs = await listRecordings(db);
    const say = recs.find((r) => r.prompt.kind === 'say');
    const sentence = recs.find((r) => r.prompt.kind === 'sentence');
    expect((await getRecording(db, say!.id))!.cardBefore).toEqual({ state: State.Review, elapsedDays: 3, scheduledDays: 3 });
    await reviewTake(db, say!.id, 'ok', new Date(2026, 9, 20, 9)); // the parent listens days later
    expect(await lastLog(db)).toMatchObject({ kind: 'say', state: State.Review, elapsedDays: 3, scheduledDays: 3 });
    await reviewTake(db, sentence!.id, 'no', new Date(2026, 9, 20, 9));
    expect(await lastLog(db)).toMatchObject({ kind: 'sentence', state: State.New, elapsedDays: 0, scheduledDays: 0 });
  });
});
