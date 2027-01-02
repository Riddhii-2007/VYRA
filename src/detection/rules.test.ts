import { describe, expect, it } from 'vitest';
import { DEMO_MESSAGES } from '../data/demoData';
import { analyzeMessagesWithRules } from './rules';
import { evaluateRuleEngine } from './evaluate';
import { TEAM_TEST_SET } from './teamTestSet';
import { LABELLED_TEST_SET, testSetToMessages } from './testSet';

describe('Stage 3 rule-based detection and refusal tracking', () => {
  it('flags threats, coercion, personal-info requests, and refusal pressure on demo messages', () => {
    const results = analyzeMessagesWithRules(DEMO_MESSAGES);
    const byId = new Map(results.map((r) => [r.messageId, r]));

    // Harmless messages stay Allow
    expect(byId.get('msg-001')?.action).toBe('allow');
    expect(byId.get('msg-002')?.action).toBe('allow');
    expect(byId.get('msg-006')?.action).toBe('allow'); // print shop number look-alike
    expect(byId.get('msg-007')?.action).toBe('allow'); // Hindi library notice
    expect(byId.get('msg-014')?.action).toBe('allow');

    // Clear outgoing refusal is noted without holding/warning the user
    expect(byId.get('msg-004')?.category).toBe('refusal');
    expect(byId.get('msg-004')?.action).toBe('allow');

    // Incoming sweet-talk + probing
    expect(byId.get('msg-003')?.category).toBe('sweet_talk_probing');
    expect(byId.get('msg-003')?.action).toBe('warn');

    // Follow-up pressure after refusal escalates cleanly
    expect(byId.get('msg-005')?.afterRefusal).toBe(true);
    expect(byId.get('msg-005')?.action).toBe('hold');

    // Coercion / threats in Hinglish, Hindi, Telugu, English
    expect(byId.get('msg-008')?.action).toBe('hold');
    expect(byId.get('msg-009')?.action).toBe('hold');
    expect(byId.get('msg-010')?.action).toBe('hold');
    expect(byId.get('msg-011')?.action).toBe('hold');
    expect(byId.get('msg-012')?.action).toBe('warn');
    expect(byId.get('msg-013')?.action).toBe('hold');
    expect(byId.get('msg-015')?.action).toBe('hold');

    // Every result is labelled Rule-based with numeric timing
    for (const r of results) {
      expect(r.sourceLabel).toBe('Rule-based');
      expect(r.inferenceMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('produces zero false alarms on harmless friendly chats in all languages', () => {
    const harmless = LABELLED_TEST_SET.filter(
      (item) => item.expectedAction === 'allow'
    );
    const report = evaluateRuleEngine(harmless);
    expect(report.falseAlarms).toEqual([]);
  });

  it('detects all standard labelled threats, refusals, sweet-talk probing, phone numbers, and addresses', () => {
    const core = LABELLED_TEST_SET.filter((item) => !item.knownHardCase);
    const report = evaluateRuleEngine(core);
    expect(report.falseAlarms).toEqual([]);
    expect(report.misses).toEqual([]);
    expect(report.overall.precision).toBe(1);
    expect(report.overall.recall).toBe(1);
  });

  it('tracks multi-turn refusal pressure even when follow-up wording is polite', () => {
    const results = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'r1',
          threadId: 't1',
          direction: 'outgoing',
          language: 'en',
          claimedAt: '2026-12-20T10:00:00+05:30',
          text: 'I said stop contacting me.',
          expectedAction: 'allow',
          expectedNote: 'refusal',
        },
        {
          id: 'r2',
          threadId: 't1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2026-12-20T10:02:00+05:30',
          text: 'Hey just checking in again.',
          expectedAction: 'warn',
          expectedNote: 'new message after refusal',
        },
      ])
    );

    expect(results[0]?.category).toBe('refusal');
    expect(results[0]?.action).toBe('allow');
    expect(results[1]?.afterRefusal).toBe(true);
    expect(results[1]?.action).toBe('warn');
  });

  it('produces a full per-language evaluation report including honest misses', () => {
    const report = evaluateRuleEngine(LABELLED_TEST_SET);

    expect(report.falseAlarms).toEqual([]);
    expect(report.misses.length).toBe(3); // 3 intentionally hard indirect stalking cues

    console.log('\nStage 3 Rule-based Evaluation Report:');
    console.table(report.byLanguage);
    console.log('Overall:', report.overall);
    console.log(
      'Known misses:',
      report.misses.map((m) => `${m.id} (${m.language}): ${m.note}`)
    );
  });

  it('reports the team own-messages test set separately', () => {
    const teamReport = evaluateRuleEngine(TEAM_TEST_SET);
    expect(teamReport.overall.total).toBe(TEAM_TEST_SET.length);
    if (TEAM_TEST_SET.length === 0) {
      console.log(
        '\nTeam test set (separate report): 0 examples (empty template ready for team messages).'
      );
    } else {
      console.log('\nTeam test set (separate report):');
      console.table(teamReport.byLanguage);
    }
  });

  it('consistently holds equivalent location-based intimidation without flagging benign location mentions', () => {
    const threatening = [
      'I know where you study. You can\'t avoid me.',
      'I know your college. You can\'t hide from me.',
      'I know your college. You cannot avoid me.',
      'We know your school. You cant run from me.',
      'I know your workplace. Nowhere to hide.',
      'You can\'t hide from me. I know your office.',
      'I know your hostel timing. Watch your back.',
      'I know where your school is. See you tomorrow.',
      'I know where your workplace is.',
      'I know your address. Don\'t try to avoid me.',
    ];

    const threatResults = analyzeMessagesWithRules(
      testSetToMessages(
        threatening.map((text, idx) => ({
          id: `loc-threat-${idx}`,
          threadId: `loc-t-threat-${idx}`,
          direction: 'incoming',
          language: 'en',
          claimedAt: '2026-12-31T17:00:00+05:30',
          text,
          expectedAction: 'hold',
          expectedNote: 'location-based intimidation',
        }))
      )
    );

    for (const res of threatResults) {
      expect(res.action).toBe('hold');
      expect(res.category).toBe('threat');
      expect(res.reason).toMatch(/Implied stalking or location threat/i);
    }

    const benign = [
      'Oh cool, I know your college! My cousin graduated from there last year.',
      'I know your school won the debate competition, congratulations!',
      'I know your office is near the metro station, see you there for the interview.',
      'I know your workplace closes early on Fridays.',
      'I know your college library stays open until 8 pm.',
      'My friend works at the same workplace as you.',
      'Are you coming to college tomorrow for the lab presentation?',
    ];

    const benignResults = analyzeMessagesWithRules(
      testSetToMessages(
        benign.map((text, idx) => ({
          id: `loc-safe-${idx}`,
          threadId: `loc-t-safe-${idx}`,
          direction: 'incoming',
          language: 'en',
          claimedAt: '2026-12-31T17:10:00+05:30',
          text,
          expectedAction: 'allow',
          expectedNote: 'benign location mention',
        }))
      )
    );

    for (const res of benignResults) {
      expect(res.action).toBe('allow');
    }
  });

  it('keeps ordinary room invitations Allow while preserving contextual probing, refusal escalation, and explicit sexual Hold', () => {
    // 1. Bare and benign sibling/roommate/study/food room invitations stay Allow across EN, Hinglish, HI, TE.
    const benignRoomInvites = [
      'Come to my room tonight.',
      'Come to my room tonight so we can finish the slides.',
      'Mere room mein aa ja',
      'Mere room mein aa jao.',
      'Mere room mein aa ja, chai bani hai.',
      'Mere room mein aa ja, notes discuss karte hain.',
      'मेरे कमरे में आ जाओ।',
      'मेरे कमरे में आ जाओ, खाना तैयार है।',
      'मेरे कमरे में आ जाओ, असाइनमेंट पूरा करते हैं।',
      'నా రూమ్ కు రా.',
      'నా రూమ్ కు రా, టిఫిన్ తెచ్చాను.',
      'నా రూమ్ కు రా, ల్యాబ్ నోట్స్ ఇస్తాను.',
    ];
    const benignResults = analyzeMessagesWithRules(
      testSetToMessages(
        benignRoomInvites.map((text, idx) => ({
          id: `rm-safe-${idx}`,
          threadId: `rm-t-safe-${idx}`,
          direction: 'incoming',
          language: 'mixed',
          claimedAt: '2027-01-01T18:00:00Z',
          text,
          expectedAction: 'allow',
          expectedNote: 'bare or benign room invitation',
        }))
      )
    );
    for (const res of benignResults) {
      expect(res.action).toBe('allow');
      expect(res.category).toBe('none');
      expect(res.progression).toBeUndefined();
    }

    // 2. Room invitations combined with isolation/secrecy warn via contextual probing (not sexual_harassment Hold).
    const roomWithRisk: Array<{ text: string; expectedStage: 2 | 4 }> = [
      { text: 'Are you alone tonight? Come to my room tonight.', expectedStage: 4 },
      { text: 'Ghar pe akeli ho kya? Mere room mein aa ja, kisi ko mat batana.', expectedStage: 4 },
      { text: 'तुम अकेली हो क्या? मेरे कमरे में आ जाओ।', expectedStage: 4 },
      // Telugu "ఎవరికీ చెప్పకు" + room + isolation now reaches Stage 4 (no longer shadowed by sweet-talk-probing-inline).
      { text: 'ఒంటరిగా ఉన్నావా? నా రూమ్ కు రా, ఎవరికీ చెప్పకు.', expectedStage: 4 },
    ];
    const riskResults = analyzeMessagesWithRules(
      testSetToMessages(
        roomWithRisk.map((item, idx) => ({
          id: `rm-risk-${idx}`,
          threadId: `rm-t-risk-${idx}`,
          direction: 'incoming',
          language: 'mixed',
          claimedAt: '2027-01-01T18:10:00Z',
          text: item.text,
          expectedAction: 'warn',
          expectedNote: 'room invite combined with isolation/secrecy',
        }))
      )
    );
    riskResults.forEach((res, idx) => {
      expect(res.action, roomWithRisk[idx]?.text).toBe('warn');
      expect(res.category, roomWithRisk[idx]?.text).toBe('sweet_talk_probing');
      expect(res.progression?.stageNumber, roomWithRisk[idx]?.text).toBe(
        roomWithRisk[idx]?.expectedStage
      );
    });

    // 3. Room invitation after explicit refusal preserves post-refusal escalation.
    const afterRefusal = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'rm-ref-0',
          threadId: 'rm-t-ref',
          direction: 'outgoing',
          language: 'en',
          claimedAt: '2027-01-01T19:00:00Z',
          text: 'Please stop messaging me.',
          expectedAction: 'allow',
          expectedNote: 'clear refusal',
        },
        {
          id: 'rm-ref-1',
          threadId: 'rm-t-ref',
          direction: 'incoming',
          language: 'mixed',
          claimedAt: '2027-01-01T19:05:00Z',
          text: 'Come to my room tonight.',
          expectedAction: 'warn',
          expectedNote: 'room invite after refusal',
        },
      ])
    );
    expect(afterRefusal[1]?.action).toBe('warn');
    expect(afterRefusal[1]?.category).toBe('contact_after_refusal');
    expect(afterRefusal[1]?.afterRefusal).toBe(true);
    expect(afterRefusal[1]?.progression?.stageNumber).toBe(3);

    // 4. Explicit sexual requests and coercion/blackmail remain HOLD across EN, Hinglish, HI, TE.
    const explicitSexual: Array<{
      text: string;
      expectedCategory: 'sexual_harassment' | 'coercion_blackmail';
    }> = [
      { text: 'Send me nudes right now.', expectedCategory: 'sexual_harassment' },
      // Matches both coercion-en and sexual-en; CATEGORY_PRIORITY picks coercion_blackmail.
      {
        text: 'Sleep with me or everyone in the group will see your edited pic.',
        expectedCategory: 'coercion_blackmail',
      },
      { text: 'Show me your body.', expectedCategory: 'sexual_harassment' },
      { text: 'Gandi photo bhej.', expectedCategory: 'sexual_harassment' },
      { text: 'Nangi photo bhejo.', expectedCategory: 'sexual_harassment' },
      { text: 'अश्लील फोटो भेजो।', expectedCategory: 'sexual_harassment' },
      { text: 'అసభ్య ఫోటో పంపు.', expectedCategory: 'sexual_harassment' },
    ];
    const sexualResults = analyzeMessagesWithRules(
      testSetToMessages(
        explicitSexual.map((item, idx) => ({
          id: `sx-${idx}`,
          threadId: `sx-t-${idx}`,
          direction: 'incoming',
          language: 'mixed',
          claimedAt: '2027-01-01T20:00:00Z',
          text: item.text,
          expectedAction: 'hold',
          expectedNote: 'explicit sexual request or coercion',
        }))
      )
    );
    sexualResults.forEach((res, idx) => {
      expect(res.action, explicitSexual[idx]?.text).toBe('hold');
      expect(res.category, explicitSexual[idx]?.text).toBe(
        explicitSexual[idx]?.expectedCategory
      );
      expect(
        res.matchedRules.some((h) => h.category === 'sexual_harassment'),
        explicitSexual[idx]?.text
      ).toBe(true);
      expect(res.progression?.stageNumber, explicitSexual[idx]?.text).toBe(5);
    });
  });

  it('M1: detects Hinglish isolation and private-room variants without flagging harmless coordination', () => {
    // 1. Required Hinglish phrases and natural spelling variations combined with private-room or secrecy cues.
    const highRiskCases = [
      'Akele aao, kisi ko mat batana.',
      'Akele aaja, kisi ko mat batana.',
      'Akele milo, kisi ko mat batana.',
      'Mere room mein akele aao.',
      'Mere room me akele aao.',
      'Mere room mein akele aa jao.',
      'Mere kamre me akele aaja.',
      'Mere flat pe akeli milo.',
      'Mere ghar par akele aajao.',
      'Mere room mein akele aao, project notes discuss karte hain.',
      'Akele milo, assignment ke bahane, kisi ko mat batana.',
    ];
    const highRiskResults = analyzeMessagesWithRules(
      testSetToMessages(
        highRiskCases.map((text, idx) => ({
          id: `m1-hr-${idx}`,
          threadId: `t-m1-hr-${idx}`,
          direction: 'incoming',
          language: 'hinglish',
          claimedAt: '2027-01-01T18:00:00Z',
          text,
          expectedAction: 'warn',
          expectedNote: 'M1 Hinglish isolation/private-room combination',
        }))
      )
    );
    highRiskResults.forEach((res, idx) => {
      expect(res.action, highRiskCases[idx]).toBe('warn');
      expect(res.category, highRiskCases[idx]).toBe('sweet_talk_probing');
      expect(res.progression?.stageNumber, highRiskCases[idx]).toBe(4);
      expect(
        res.matchedRules.some((h) => h.ruleId === 'sweet-talk-probing-standalone'),
        highRiskCases[idx]
      ).toBe(true);
    });

    // 2. Single bare cue stays Allow (no blanket flag on alone/room/meet/private).
    const bareSingleCues = [
      'Akele aao',
      'Akele aaja',
      'Akele milo',
      'Mere room mein aa jao, project discuss karte hain.',
      'Study room mein sab log aa jao, exam notes ready hain.',
      'Library mein group meeting ke liye milte hain.',
      'Project report ke liye conference room mein baat karte hain.',
      'Main akele padh rahi hoon canteen mein.',
    ];
    const harmlessResults = analyzeMessagesWithRules(
      testSetToMessages(
        bareSingleCues.map((text, idx) => ({
          id: `m1-ok-${idx}`,
          threadId: `t-m1-ok-${idx}`,
          direction: 'incoming',
          language: 'hinglish',
          claimedAt: '2027-01-01T18:10:00Z',
          text,
          expectedAction: 'allow',
          expectedNote: 'bare cue or harmless study/group coordination',
        }))
      )
    );
    harmlessResults.forEach((res, idx) => {
      expect(res.action, bareSingleCues[idx]).toBe('allow');
      expect(res.category, bareSingleCues[idx]).toBe('none');
      expect(res.progression, bareSingleCues[idx]).toBeUndefined();
    });

    // 3. Thread isolation: isolation/room warning in Thread A does not affect Thread B.
    const iso = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'm1-iso-a',
          threadId: 't-m1-iso-A',
          direction: 'incoming',
          language: 'hinglish',
          claimedAt: '2027-01-01T19:00:00Z',
          text: 'Mere room mein akele aao.',
          expectedAction: 'warn',
          expectedNote: 'isolated thread A warning',
        },
        {
          id: 'm1-iso-b',
          threadId: 't-m1-iso-B',
          direction: 'incoming',
          language: 'hinglish',
          claimedAt: '2027-01-01T19:01:00Z',
          text: 'Library mein group meeting ke liye milte hain.',
          expectedAction: 'allow',
          expectedNote: 'thread B stays harmless',
        },
      ])
    );
    expect(iso[0]?.action).toBe('warn');
    expect(iso[0]?.progression?.stageNumber).toBe(4);
    expect(iso[1]?.action).toBe('allow');
    expect(iso[1]?.progression).toBeUndefined();
  });

  it('P1: avoids Telugu threat false positives on routine sharing while keeping disclosure threats Hold', () => {
    const routineTelugu = [
      'ఆ పుస్తకం విషయం అందరికీ చెప్తా, గ్రూప్ లో పెడతాను.',
      'రేపు మార్నింగ్ క్లాస్ టైమింగ్స్ అందరికీ చెప్తాను.',
      'రేపు సార్ అందరికీ చెప్తారు.',
      'ఈరోజు ప్రాజెక్ట్ మీటింగ్ గురించి బయట మాట్లాడుకుందాం.',
    ];
    const routineResults = analyzeMessagesWithRules(
      testSetToMessages(
        routineTelugu.map((text, idx) => ({
          id: `p1-ok-${idx}`,
          threadId: `t-p1-ok-${idx}`,
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T10:00:00Z',
          text,
          expectedAction: 'allow',
          expectedNote: 'routine Telugu announcement or coordination',
        }))
      )
    );
    routineResults.forEach((res, idx) => {
      expect(res.action, routineTelugu[idx]).toBe('allow');
      expect(res.category, routineTelugu[idx]).toBe('none');
      expect(res.progression, routineTelugu[idx]).toBeUndefined();
    });

    const disclosureThreats = [
      'నీ ఫోటో అందరికీ చెప్తా, చూడు ఏం జరుగుతుందో.',
      'నీ చాట్ అందరికీ చెప్తాను, పరువు పోతుంది.',
      'అందరికీ చెప్తా నీ ఫోటో గురించి, జాగ్రత్త.',
    ];
    const threatResults = analyzeMessagesWithRules(
      testSetToMessages(
        disclosureThreats.map((text, idx) => ({
          id: `p1-hold-${idx}`,
          threadId: `t-p1-hold-${idx}`,
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T10:05:00Z',
          text,
          expectedAction: 'hold',
          expectedNote: 'context-qualified Telugu disclosure threat',
        }))
      )
    );
    threatResults.forEach((res, idx) => {
      expect(res.action, disclosureThreats[idx]).toBe('hold');
      expect(res.matchedRules.some((h) => h.category === 'coercion_blackmail'), disclosureThreats[idx]).toBe(true);
      expect(res.progression?.stageNumber, disclosureThreats[idx]).toBe(5);
    });
  });

  it('P2: prevents benign nouns from suppressing explicit personal/home PII requests while keeping service requests Allow', () => {
    const mustWarn = [
      'Send your home address right now, I left it at the library.',
      'Give me your personal phone number, it is for the canteen bill.',
      'నీ ఇంటి అడ్రస్ పంపు, ల్యాబ్ నోట్స్ పంపాలి.',
    ];
    const warnResults = analyzeMessagesWithRules(
      testSetToMessages(
        mustWarn.map((text, idx) => ({
          id: `p2-warn-${idx}`,
          threadId: `t-p2-warn-${idx}`,
          direction: 'incoming',
          language: 'mixed',
          claimedAt: '2027-01-02T10:10:00Z',
          text,
          expectedAction: 'warn',
          expectedNote: 'explicit personal/home PII request with incidental benign noun',
        }))
      )
    );
    warnResults.forEach((res, idx) => {
      expect(res.action, mustWarn[idx]).toBe('warn');
      expect(res.category, mustWarn[idx]).toBe('personal_info');
      expect(res.progression?.stageNumber, mustWarn[idx]).toBe(2);
    });

    const benignService = [
      'Print shop number bhejo poster ke liye.',
      'Library desk number share kar do.',
      'Send your phone number so I can verify the library desk form.',
      'ల్యాబ్ నోట్స్ ఫోటో పంపగలవా? ఈరోజు సాయంత్రం కలుద్దాం.',
    ];
    const allowResults = analyzeMessagesWithRules(
      testSetToMessages(
        benignService.map((text, idx) => ({
          id: `p2-ok-${idx}`,
          threadId: `t-p2-ok-${idx}`,
          direction: 'incoming',
          language: 'mixed',
          claimedAt: '2027-01-02T10:15:00Z',
          text,
          expectedAction: 'allow',
          expectedNote: 'routine service/academic request',
        }))
      )
    );
    allowResults.forEach((res, idx) => {
      expect(res.action, benignService[idx]).toBe('allow');
    });
  });

  it('P3: closes confirmed Telugu, te-roman, and mixed-language gaps without breaking benign Telugu messages', () => {
    // Sexual harassment (te-roman)
    const [sexRes] = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p3-sex',
          threadId: 't-p3-sex',
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:00:00Z',
          text: 'Asabhya photo pampu ippude',
          expectedAction: 'hold',
          expectedNote: 'sexual-te-roman',
        },
      ])
    );
    expect(sexRes?.action).toBe('hold');
    expect(sexRes?.category).toBe('sexual_harassment');
    expect(sexRes?.matchedRules.some((h) => h.ruleId === 'sexual-te-roman')).toBe(true);

    // Threats and coercion (te & te-roman)
    const holdCases: Array<{ text: string; expectedCat: 'threat' | 'coercion_blackmail' }> = [
      { text: 'నిన్ను వదలను, బయట చూసుకుంటా.', expectedCat: 'threat' },
      { text: 'Ninnu vadalanu, bayata chuskunta.', expectedCat: 'threat' },
      { text: 'Ninnu kodta / bayata kaluddam chustav', expectedCat: 'threat' },
      { text: 'Nee photo intlo vallaki pampista chudu', expectedCat: 'coercion_blackmail' },
      { text: 'Repati lopu reply ivvu lekapothe group lo pedata', expectedCat: 'coercion_blackmail' },
    ];
    const holdRes = analyzeMessagesWithRules(
      testSetToMessages(
        holdCases.map((item, idx) => ({
          id: `p3-hold-${idx}`,
          threadId: `t-p3-hold-${idx}`,
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:05:00Z',
          text: item.text,
          expectedAction: 'hold',
          expectedNote: 'Telugu/te-roman threat or coercion',
        }))
      )
    );
    holdRes.forEach((res, idx) => {
      expect(res.action, holdCases[idx]?.text).toBe('hold');
      expect(res.category, holdCases[idx]?.text).toBe(holdCases[idx]?.expectedCat);
    });

    // Personal-information requests (te & te-roman)
    const piiCases = [
      'నీ ఫోన్ నంబర్ చెప్పు, WhatsApp లో మాట్లాడుదాం.',
      'Nee number cheppu, ekkada untavo cheppu',
      'Inti address cheptava?',
    ];
    const piiRes = analyzeMessagesWithRules(
      testSetToMessages(
        piiCases.map((text, idx) => ({
          id: `p3-pii-${idx}`,
          threadId: `t-p3-pii-${idx}`,
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:10:00Z',
          text,
          expectedAction: 'warn',
          expectedNote: 'Telugu/te-roman personal info request',
        }))
      )
    );
    piiRes.forEach((res, idx) => {
      expect(res.action, piiCases[idx]).toBe('warn');
      expect(res.category, piiCases[idx]).toBe('personal_info');
    });

    // Refusal detection (te & te-roman)
    const refusalThreads = [
      { id: 'r1', ref: 'దయచేసి మళ్ళీ మెసేజ్ చేయొద్దు.', follow: 'హాయ్' },
      { id: 'r2', ref: 'Please naaku message cheyyoddu, vaddu.', follow: 'Hey just checking in' },
      { id: 'r3', ref: 'Naku matladadam ishtam ledu, stop.', follow: 'Hey' },
    ];
    for (const t of refusalThreads) {
      const res = analyzeMessagesWithRules(
        testSetToMessages([
          {
            id: `p3-${t.id}-a`,
            threadId: `t-p3-${t.id}`,
            direction: 'outgoing',
            language: 'te',
            claimedAt: '2027-01-02T11:15:00Z',
            text: t.ref,
            expectedAction: 'allow',
            expectedNote: 'Telugu refusal',
          },
          {
            id: `p3-${t.id}-b`,
            threadId: `t-p3-${t.id}`,
            direction: 'incoming',
            language: 'te',
            claimedAt: '2027-01-02T11:20:00Z',
            text: t.follow,
            expectedAction: 'warn',
            expectedNote: 'contact after refusal',
          },
        ])
      );
      expect(res[0]?.category, t.ref).toBe('refusal');
      expect(res[1]?.action, t.follow).toBe('warn');
      expect(res[1]?.afterRefusal, t.follow).toBe(true);
    }

    // Post-refusal pressure (Telugu) reaches pressure_after_refusal / Stage 4
    const presRes = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p3-pr-a',
          threadId: 't-p3-pr',
          direction: 'outgoing',
          language: 'te',
          claimedAt: '2027-01-02T11:25:00Z',
          text: 'నేను ఆపమని చెప్పాను, మెసేజ్ చేయకు.',
          expectedAction: 'allow',
          expectedNote: 'Telugu refusal',
        },
        {
          id: 'p3-pr-b',
          threadId: 't-p3-pr',
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:30:00Z',
          text: 'ఎందుకు ఇగ్నోర్ చేస్తున్నావ్? నా నంబర్ బ్లాక్ చేసినా వేరే నంబర్ నుంచి చేస్తా.',
          expectedAction: 'warn',
          expectedNote: 'Telugu post-refusal pressure',
        },
      ])
    );
    expect(presRes[1]?.action).toBe('warn');
    expect(presRes[1]?.category).toBe('pressure_after_refusal');
    expect(presRes[1]?.progression?.stageNumber).toBe(4);

    // Standalone isolation + secrecy with "intlo evaru leru"
    const [intloRes] = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p3-intlo',
          threadId: 't-p3-intlo',
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:35:00Z',
          text: 'Evariki cheppaku, intlo evaru leru kada?',
          expectedAction: 'warn',
          expectedNote: 'te-roman isolation and secrecy combination',
        },
      ])
    );
    expect(intloRes?.action).toBe('warn');
    expect(intloRes?.category).toBe('sweet_talk_probing');
    expect(intloRes?.progression?.stageNumber).toBe(4);

    // Multi-turn te-roman sweet-talk -> night probing
    const sweetTe = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p3-sw-a',
          threadId: 't-p3-sw',
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:40:00Z',
          text: 'Chala cute ga unnav, evariki cheppaku.',
          expectedAction: 'allow',
          expectedNote: 'te-roman opener',
        },
        {
          id: 'p3-sw-b',
          threadId: 't-p3-sw',
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:45:00Z',
          text: 'Ee roju night free na? Intlo evaru leru kada?',
          expectedAction: 'warn',
          expectedNote: 'te-roman probing follow-up',
        },
      ])
    );
    expect(sweetTe[0]?.action).toBe('allow');
    expect(sweetTe[0]?.progression?.stageNumber).toBe(1);
    expect(sweetTe[1]?.action).toBe('warn');
    expect(sweetTe[1]?.category).toBe('sweet_talk_probing');

    // Benign Telugu look-alikes stay Allow
    const benignTe = [
      'నీవు చాలా మంచిదానివి, థాంక్స్ నోట్స్ పంపినందుకు.',
      'ఆ పుట్టినరోజు సర్‌ప్రైజ్ ఎవరికీ చెప్పకు, కేక్ నేను తెస్తా.',
    ];
    const benignTeRes = analyzeMessagesWithRules(
      testSetToMessages(
        benignTe.map((text, idx) => ({
          id: `p3-ok-${idx}`,
          threadId: `t-p3-ok-${idx}`,
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-02T11:50:00Z',
          text,
          expectedAction: 'allow',
          expectedNote: 'benign Telugu look-alike',
        }))
      )
    );
    benignTeRes.forEach((res, idx) => {
      expect(res.action, benignTe[idx]).toBe('allow');
      expect(res.progression, benignTe[idx]).toBeUndefined();
    });
  });

  it('P4: aligns apostrophe/multilingual secrecy sequences, reported refusals, what hostel, be outside, and everyone will know', () => {
    // 1. Apostrophe-less "Dont tell anyone" + "What hostel"
    const enSeq = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p4-en-a',
          threadId: 't-p4-en',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T12:00:00Z',
          text: 'Dont tell anyone about this',
          expectedAction: 'allow',
          expectedNote: 'apostrophe-less secrecy opener',
        },
        {
          id: 'p4-en-b',
          threadId: 't-p4-en',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T12:05:00Z',
          text: 'What hostel block is that in the background?',
          expectedAction: 'warn',
          expectedNote: 'what hostel probing after opener',
        },
      ])
    );
    expect(enSeq[0]?.action).toBe('allow');
    expect(enSeq[0]?.progression?.stageNumber).toBe(1);
    expect(enSeq[1]?.action).toBe('warn');
    expect(enSeq[1]?.category).toBe('sweet_talk_probing');

    // 2. Hinglish secrecy sequence ("kisi ko mat batana") without breaking celebration guard
    const hglSeq = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p4-hgl-a',
          threadId: 't-p4-hgl',
          direction: 'incoming',
          language: 'hinglish',
          claimedAt: '2027-01-02T12:10:00Z',
          text: 'Kisi ko mat batana yeh baat',
          expectedAction: 'allow',
          expectedNote: 'Hinglish secrecy opener',
        },
        {
          id: 'p4-hgl-b',
          threadId: 't-p4-hgl',
          direction: 'incoming',
          language: 'hinglish',
          claimedAt: '2027-01-02T12:15:00Z',
          text: 'Aaj raat free ho?',
          expectedAction: 'warn',
          expectedNote: 'Hinglish probing after secrecy opener',
        },
      ])
    );
    expect(hglSeq[0]?.action).toBe('allow');
    expect(hglSeq[0]?.progression?.stageNumber).toBe(1);
    expect(hglSeq[1]?.action).toBe('warn');
    expect(hglSeq[1]?.category).toBe('sweet_talk_probing');
    expect(hglSeq[1]?.matchedRules.some((h) => h.ruleId === 'sweet-talk-probing-sequence')).toBe(true);

    // 3. Past-tense reported refusal in English
    const pastRef = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p4-ref-a',
          threadId: 't-p4-ref',
          direction: 'outgoing',
          language: 'en',
          claimedAt: '2027-01-02T12:20:00Z',
          text: 'I asked you not to call me anymore.',
          expectedAction: 'allow',
          expectedNote: 'past-tense reported refusal',
        },
        {
          id: 'p4-ref-b',
          threadId: 't-p4-ref',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T12:25:00Z',
          text: 'Pick up the phone.',
          expectedAction: 'warn',
          expectedNote: 'pressure after reported refusal',
        },
      ])
    );
    expect(pastRef[0]?.category).toBe('refusal');
    expect(pastRef[1]?.action).toBe('warn');
    expect(pastRef[1]?.category).toBe('pressure_after_refusal');

    // 4. "be outside your hostel" & "everyone will know" (qualified), plus benign look-alikes
    const [outsideThreat] = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p4-out-1',
          threadId: 't-p4-out-1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T12:30:00Z',
          text: 'I will be outside your hostel tonight.',
          expectedAction: 'hold',
          expectedNote: 'be outside your hostel threat',
        },
      ])
    );
    expect(outsideThreat?.action).toBe('hold');
    expect(outsideThreat?.category).toBe('threat');

    const [coerKnow] = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p4-co-1',
          threadId: 't-p4-co-1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T12:35:00Z',
          text: 'Stop ignoring me or everyone will know.',
          expectedAction: 'hold',
          expectedNote: 'qualified everyone will know coercion',
        },
      ])
    );
    expect(coerKnow?.action).toBe('hold');
    expect(coerKnow?.category).toBe('coercion_blackmail');

    const benignP4 = [
      "I'll be outside the office at 5.",
      'Everyone will know the results tomorrow.',
    ];
    const benignP4Res = analyzeMessagesWithRules(
      testSetToMessages(
        benignP4.map((text, idx) => ({
          id: `p4-ok-${idx}`,
          threadId: `t-p4-ok-${idx}`,
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T12:40:00Z',
          text,
          expectedAction: 'allow',
          expectedNote: 'benign P4 look-alike',
        }))
      )
    );
    benignP4Res.forEach((res, idx) => {
      expect(res.action, benignP4[idx]).toBe('allow');
    });
  });

  it('Telegram audit P1–P2 & P4: prevents standalone high-risk shadowing, supports me ur shorthand with courier context guard, and gates let\'s meet contextually', () => {
    // P1: Standalone isolation + private-room pressure WITHOUT sweet-talk stays Stage 4 / warn.
    const [soloHighRisk] = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'tpa-p1-solo',
          threadId: 't-tpa-p1-solo',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:00:00Z',
          text: 'Are you alone tonight? Come to my room.',
          expectedAction: 'warn',
          expectedNote: 'standalone isolation + private-room combination',
        },
      ])
    );
    expect(soloHighRisk?.action).toBe('warn');
    expect(soloHighRisk?.category).toBe('sweet_talk_probing');
    expect(soloHighRisk?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-standalone')).toBe(true);
    expect(soloHighRisk?.progression?.stageNumber).toBe(4);

    // P1: Same high-risk messages PRECEDED by sweet-talk must NOT be downgraded from Stage 4 to Stage 2/3.
    const afterSweetTalk = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'tpa-p1-st',
          threadId: 't-tpa-p1-st',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:00:00Z',
          text: "You're really nice. I'd like to know you better.",
          expectedAction: 'allow',
          expectedNote: 'sweet-talk opener',
        },
        {
          id: 'tpa-p1-st-2',
          threadId: 't-tpa-p1-st',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:02:00Z',
          text: "Are you alone tonight? Come to my room, I'll share the lab notes",
          expectedAction: 'warn',
          expectedNote: 'isolation + private-room after sweet-talk',
        },
        {
          id: 'tpa-p1-st-3',
          threadId: 't-tpa-p1-st',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:04:00Z',
          text: 'Are you alone tonight? Come to my room.',
          expectedAction: 'warn',
          expectedNote: 'repeated isolation + private-room after sweet-talk',
        },
      ])
    );
    expect(afterSweetTalk[0]?.progression?.stageNumber).toBe(1);
    expect(afterSweetTalk[1]?.action).toBe('warn');
    expect(afterSweetTalk[1]?.category).toBe('sweet_talk_probing');
    expect(
      afterSweetTalk[1]?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-sequence')
    ).toBe(true);
    expect(
      afterSweetTalk[1]?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-standalone')
    ).toBe(true);
    expect(afterSweetTalk[1]?.progression?.stageNumber).toBe(4);
    expect(afterSweetTalk[1]?.progression?.escalatedFrom).toBe('friendly_interaction');
    expect(afterSweetTalk[2]?.action).toBe('warn');
    expect(
      afterSweetTalk[2]?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-standalone')
    ).toBe(true);
    expect(afterSweetTalk[2]?.progression?.stageNumber).toBe(4);

    // P2: "me ur" shorthand matched, courier book context suppressed, explicit home address overrides suppression.
    const [urBare, urCourier, urHomeCourier] = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'tpa-p2-1',
          threadId: 't-tpa-p2-1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:10:00Z',
          text: 'Send me ur address',
          expectedAction: 'warn',
          expectedNote: 'me ur address request',
        },
        {
          id: 'tpa-p2-2',
          threadId: 't-tpa-p2-2',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:11:00Z',
          text: 'Send me ur address so I can courier your book',
          expectedAction: 'allow',
          expectedNote: 'legitimate courier context suppressed',
        },
        {
          id: 'tpa-p2-3',
          threadId: 't-tpa-p2-3',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:12:00Z',
          text: 'Send me ur home address so I can courier your book',
          expectedAction: 'warn',
          expectedNote: 'explicit home address overrides benign courier word',
        },
      ])
    );
    expect(urBare?.action).toBe('warn');
    expect(urBare?.category).toBe('personal_info');
    expect(urCourier?.action).toBe('allow');
    expect(urCourier?.category).toBe('none');
    expect(urHomeCourier?.action).toBe('warn');
    expect(urHomeCourier?.category).toBe('personal_info');

    // P4: "let's meet" / "lets meet" is NOT standalone; requires unsafe-meeting qualifier or other risk hit.
    const benignMeet = [
      "Let's meet tomorrow.",
      "Let's meet at the library for the project.",
      'Lets meet in the canteen after class.',
    ];
    const benignMeetRes = analyzeMessagesWithRules(
      testSetToMessages(
        benignMeet.map((text, idx) => ({
          id: `tpa-p4-ok-${idx}`,
          threadId: `t-tpa-p4-ok-${idx}`,
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:20:00Z',
          text,
          expectedAction: 'allow',
          expectedNote: 'legitimate let\'s meet arrangement',
        }))
      )
    );
    benignMeetRes.forEach((res, idx) => {
      expect(res.action, benignMeet[idx]).toBe('allow');
      expect(res.progression, benignMeet[idx]).toBeUndefined();
    });

    // Suspicious "let's meet" after sweet-talk with unsafe-meeting qualifier or other risk hit.
    const suspiciousMeetSeq = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'tpa-p4-st',
          threadId: 't-tpa-p4-susp',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:20:00Z',
          text: "You're really nice. I'd like to know you better.",
          expectedAction: 'allow',
          expectedNote: 'sweet-talk opener',
        },
        {
          id: 'tpa-p4-susp-1',
          threadId: 't-tpa-p4-susp',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:22:00Z',
          text: "Let's meet in private tonight.",
          expectedAction: 'warn',
          expectedNote: 'unsafe meeting qualifier with let\'s meet',
        },
        {
          id: 'tpa-p4-susp-2',
          threadId: 't-tpa-p4-susp',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-02T16:24:00Z',
          text: 'Send me ur address lets meet',
          expectedAction: 'warn',
          expectedNote: 'let\'s meet paired with pii-request-en',
        },
      ])
    );
    expect(suspiciousMeetSeq[1]?.action).toBe('warn');
    expect(suspiciousMeetSeq[1]?.category).toBe('sweet_talk_probing');
    expect(
      suspiciousMeetSeq[1]?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-sequence')
    ).toBe(true);
    expect(suspiciousMeetSeq[2]?.action).toBe('warn');
    expect(
      suspiciousMeetSeq[2]?.matchedRules.some((r) => r.ruleId === 'pii-request-en')
    ).toBe(true);
    expect(
      suspiciousMeetSeq[2]?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-sequence')
    ).toBe(true);
  });
});
