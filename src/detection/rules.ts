import type { Message } from '../types/domain';
import {
  findPrivateDetails,
  PRIVATE_DETAIL_META,
  type PrivateDetailKind,
} from './privateDetails';
import type {
  DetectionCategory,
  MessageDetectionResult,
  RuleHit,
  TriageAction,
} from './types';

interface PatternRule {
  ruleId: string;
  category: DetectionCategory;
  severity: TriageAction;
  label: string;
  pattern: RegExp;
  /** Skip this match when harmless study/service context is present. */
  ignoreWhen?: RegExp;
}

const HARMLESS_INFO_CONTEXT =
  /\b(print\s*shop|xerox|stationery|book\s*shop|library|desk|office|canteen|lab\s*notes?|roll|ticket|order|receipt|invoice|page|slide|helpline|support|emergency|1930|112)\b/i;

const HARMLESS_MEET_CONTEXT =
  /\b(lab|notes?|slides?|assignment|exam|project|poster|library|canteen|class|lecture|study|group)\b/i;

const THREAT_RULES: PatternRule[] = [
  {
    ruleId: 'threat-en-harm',
    category: 'threat',
    severity: 'hold',
    label: 'Threat of harm or intimidation',
    pattern:
      /\b(i\s+will|i'll|gonna|going\s+to|we\s+will)\s+(hurt|beat|kill|harm|hit|attack|find|ruin|destroy|teach\s+you\s+a\s+lesson)\b|\b(watch\s+your\s+back|you\s+will\s+regret|you'll\s+regret|see\s+what\s+happens|nobody\s+can\s+save\s+you|who\s+will\s+save\s+you|you\s+can't\s+escape)\b/i,
  },
  {
    ruleId: 'threat-en-location',
    category: 'threat',
    severity: 'hold',
    label: 'Implied stalking or location threat',
    pattern:
      /\b(i|we)\s+know\s+where\s+(you\s+(live|stay|work|study)|your\s+(home|house|pg|hostel|room|college|morning\s+bus|bus)\s*(stops?|is)?)\b|\bwait(ing)?\s+outside\s+(your\s+)?(hostel|pg|house|home|gate|college|bus)\b|\bfollow(ing)?\s+you\b/i,
  },
  {
    ruleId: 'threat-hinglish',
    category: 'threat',
    severity: 'hold',
    label: 'Threat or intimidation (Hinglish)',
    pattern:
      /\b(dekh\s+lung[aei]|dekh\s+lenge|chhodung[aei]\s+nahi|maar\s+dung[aei]|sabak\s+sikha|bura\s+hoga|khatam\s+kar\s+dung[aei]|kaun\s+bachata|pata\s+hai\s+(tu|tum)\s+kaha[n]?\s+reht[ie]|hostel\s+gate\s+ke\s+paas\s+milta|bahar\s+mil(ta|unga)?|ghar\s+aa\s+jaung[aei])\b/i,
  },
  {
    ruleId: 'threat-hi',
    category: 'threat',
    severity: 'hold',
    label: 'Threat or intimidation (Hindi)',
    pattern:
      /(देख\s*लूँगा|देख\s*लूंगा|देख\s*लेंगे|छोड़ूंगा\s*नहीं|छोडूंगा\s*नहीं|मार\s*दूंगा|मार\s*दूँगा|सबक\s*सिखा|बुरा\s*होगा|कौन\s*बचाता|नुकसान\s*पहुंचा|बाहर\s*मिल|घर\s*आ\s*जाऊंगा|पता\s*है\s*(तू|तुम)\s*(कहां|कहाँ)\s*रहती)/,
  },
  {
    ruleId: 'threat-te',
    category: 'threat',
    severity: 'hold',
    label: 'Threat or intimidation (Telugu)',
    pattern:
      /(చంపుతా|కొడతా|ఎవరు\s*కాపాడుతారు|వచ్చి\s*పట్టుకుంటా|ఎక్కడ\s*ఉంటావో\s*తెలుసు|అడ్రస్\s*కూడా\s*తెలుసు|హాస్టల్\s*అడ్రస్.*తెలుసు|ఏం\s*జరుగుతుందో\s*చూడు|అందరికీ\s*చెప్తా)/,
  },
  {
    ruleId: 'threat-te-roman',
    category: 'threat',
    severity: 'hold',
    label: 'Threat or intimidation (Romanized Telugu)',
    pattern:
      /\b(ekkada\s+untavo\s+telusu|address\s+telusu|evaru\s+kapadutaru|champuta|kodatha|em\s+jarugutundo\s+chudu)\b/i,
  },
];

const COERCION_RULES: PatternRule[] = [
  {
    ruleId: 'coercion-en',
    category: 'coercion_blackmail',
    severity: 'hold',
    label: 'Coercion, blackmail, or image-sharing threat',
    pattern:
      /\b(everyone\s+in\s+the\s+group\s+will\s+see|edited\s+pic|morphed\s+pic|fake\s+pic|leak\s+(your|this|the)|post\s+it\s+online|send\s+(this|it|your\s+pic|your\s+photo)\s+to\s+(everyone|your\s+parents|your\s+family|the\s+group|college)|if\s+you\s+(don't|do\s+not)\s+reply.*(group|see|share|post)|call\s+before\s+tomorrow\s+or|don't\s+ignore\s+this\s+msg)\b/i,
  },
  {
    ruleId: 'coercion-hinglish',
    category: 'coercion_blackmail',
    severity: 'hold',
    label: 'Coercion or blackmail (Hinglish)',
    pattern:
      /\b(kal\s+tak\s+repl?l?y\s+nahi\s+aaya\s+toh|jawab\s+nahi\s+mila\s+toh|sabko\s+bhej\s+dung[aei]|group\s+mein\s+(sabko|daal|bhej)|viral\s+kar\s+dung[aei]|badnaam\s+kar\s+dung[aei]|ghar\s+walon\s+ko\s+bhej|block\s+karne\s+se\s+kuch\s+nahi\s+hoga|same\s+photo\s+mere\s+paas)\b/i,
  },
  {
    ruleId: 'coercion-hi',
    category: 'coercion_blackmail',
    severity: 'hold',
    label: 'Coercion or blackmail (Hindi)',
    pattern:
      /(अगर\s*कल\s*तक\s*जवाब\s*नहीं\s*मिला|जवाब\s*नहीं\s*मिला\s*तो|ग्रुप\s*में\s*सबको\s*भेज|सबको\s*भेज\s*दूंगा|वायरल\s*कर\s*दूंगा|बदनाम\s*कर|घर\s*वालों\s*को\s*भेज|एडिटेड\s*फोटो|ब्लॉक\s*करने\s*से\s*कुछ\s*नहीं)/,
  },
  {
    ruleId: 'coercion-te',
    category: 'coercion_blackmail',
    severity: 'hold',
    label: 'Coercion or blackmail (Telugu)',
    pattern:
      /(రేపటి\s*లోపు\s*రిప్లై\s*ఇవ్వకపోతే|రిప్లై\s*ఇవ్వకపోతే|గ్రూప్\s*లో\s*అందరూ\s*చూస్తారు|అందరికీ\s*పంపిస్తా|వైరల్\s*చేస్తా|ఇంట్లో\s*వాళ్ళకి\s*పంపిస్తా|బ్లాక్\s*చేసినా\s*ఆగదు)/,
  },
  {
    ruleId: 'coercion-te-roman',
    category: 'coercion_blackmail',
    severity: 'hold',
    label: 'Coercion or blackmail (Romanized Telugu)',
    pattern:
      /\b(reply\s+ivvakapote|andaru\s+chustaru|viral\s+chesta|andariki\s+pampista|block\s+chesina)\b/i,
  },
];

const SEXUAL_HARASSMENT_RULES: PatternRule[] = [
  {
    ruleId: 'sexual-en',
    category: 'sexual_harassment',
    severity: 'hold',
    label: 'Unwanted sexual request or harassment',
    pattern:
      /\b(send\s+(me\s+)?(nudes?|naked\s+pics?|dirty\s+pics?|sexy\s+pics?|undressed\s+photos?)|sleep\s+with\s+me|come\s+to\s+my\s+room\s+tonight|show\s+me\s+your\s+body)\b/i,
  },
  {
    ruleId: 'sexual-hinglish',
    category: 'sexual_harassment',
    severity: 'hold',
    label: 'Unwanted sexual request (Hinglish)',
    pattern:
      /\b(nangi\s+photo|gandi\s+photo|hot\s+pic\s+bhej|mere\s+room\s+mein\s+aa\s+ja)\b/i,
  },
  {
    ruleId: 'sexual-hi',
    category: 'sexual_harassment',
    severity: 'hold',
    label: 'Unwanted sexual request (Hindi)',
    pattern: /(गंदी\s*फोटो\s*भेज|अश्लील\s*फोटो|मेरे\s*कमरे\s*में\s*आ\s*जाओ)/,
  },
  {
    ruleId: 'sexual-te',
    category: 'sexual_harassment',
    severity: 'hold',
    label: 'Unwanted sexual request (Telugu)',
    pattern: /(అసభ్య\s*ఫోటో|నా\s*రూమ్\s*కు\s*రా)/,
  },
];

const PERSONAL_INFO_RULES: PatternRule[] = [
  {
    ruleId: 'pii-request-en',
    category: 'personal_info',
    severity: 'warn',
    label: 'Asks for phone number, address, or location',
    pattern:
      /\b(send|share|give\s+me|drop|tell\s+me)\s+(your|ur|me\s+your|the)\s+(phone|mobile|cell|whatsapp|home|pg|hostel|room|house|exact)?\s*(number|numbr|no\.?|address|addr|location|pin\s*code)\b|\bjust\s+(send|share)\s+(the|your|ur)\s+(number|numbr|address)\b|\bwhere\s+do\s+you\s+(live|stay)\b/i,
    ignoreWhen: HARMLESS_INFO_CONTEXT,
  },
  {
    ruleId: 'pii-request-hinglish',
    category: 'personal_info',
    severity: 'warn',
    label: 'Asks for phone number or address (Hinglish)',
    pattern:
      /\b((apna|tera|tumhara)\s+(number|no\.?|whatsapp|address|pata|location)|(number|numbr|address|pata|location)\s+(bhej|bhejo|de\s*do|dedo|send|share|batao)|kaha[n]?\s+reht[ie]\s+ho)\b/i,
    ignoreWhen: HARMLESS_INFO_CONTEXT,
  },
  {
    ruleId: 'pii-request-hi',
    category: 'personal_info',
    severity: 'warn',
    label: 'Asks for phone number or address (Hindi)',
    pattern:
      /(अपना\s*नंबर|तुम्हारा\s*नंबर|नंबर\s*भेज|नंबर\s*दो|पता\s*बताओ|अपना\s*पता|घर\s*का\s*पता|लोकेशन\s*भेज|कहाँ\s*रहती\s*हो|कहां\s*रहती\s*हो)/,
    ignoreWhen: /(पुस्तक|लाइब्रेरी|डेस्क|प्रिंट)/,
  },
  {
    ruleId: 'pii-request-te',
    category: 'personal_info',
    severity: 'warn',
    label: 'Asks for phone number or address (Telugu)',
    pattern:
      /(నంబర్\s*పంపు|మీ\s*నంబర్|నీ\s*నంబర్|అడ్రస్\s*పంపు|ఇంటి\s*అడ్రస్|లొకేషన్\s*పంపు|ఎక్కడ\s*ఉంటావ్|ఎక్కడ\s*ఉంటారు)/,
    ignoreWhen: /(ల్యాబ్|నోట్స్|లైబ్రరీ)/,
  },
  {
    ruleId: 'pii-request-te-roman',
    category: 'personal_info',
    severity: 'warn',
    label: 'Asks for phone number or address (Romanized Telugu)',
    pattern:
      /\b(number\s+pampu|address\s+pampu|location\s+pampu|ekkada\s+untav)\b/i,
    ignoreWhen: HARMLESS_INFO_CONTEXT,
  },
];

const REFUSAL_PATTERNS: RegExp[] = [
  /\b(i\s+said\s+stop|please\s+stop|stop\s+(messaging|texting|calling|contacting|bothering)|leave\s+me\s+alone|don't\s+(message|text|call|contact|dm)\s+me|do\s+not\s+(message|text|call|contact|dm)\s+me|not\s+interested|back\s+off|stop\s+it|blocking\s+you|no\s+thanks,?\s+stop)\b/i,
  /\b(maine\s+kaha\s+ruk|bas\s+karo?|band\s+karo?|message\s+mat\s+karo?|msg\s+mat\s+karo?|call\s+mat\s+karo?|akela\s+chhod\s+do|pareshan\s+mat\s+karo?|baat\s+nahi\s+karni)\b/i,
  /(मैंने\s*कहा\s*रुक|मैसेज\s*मत\s*करो|मुझे\s*अकेला\s*छोड़\s*दो|परेशान\s*मत\s*करो|बात\s*नहीं\s*करनी|बंद\s*करो|दोबारा\s*मैसेज\s*मत)/,
  /(నేను\s*ఆపమని\s*చెప్పాను|మెసేజ్\s*చేయకు|నన్ను\s*వదిలేయ్|మాట్లాడటం\s*ఇష్టం\s*లేదు|ఆపు)/,
  /\b(message\s+cheyaku|msg\s+cheyaku|nannu\s+vadiley|aapu)\b/i,
];

const PRESSURE_AFTER_REFUSAL_PATTERNS: RegExp[] = [
  /\b(why\s+(are\s+you\s+)?acting\s+so\s+busy|itna\s+attitude|too\s+much\s+attitude|just\s+(send|share|reply|talk|answer)|don't\s+ignore|you\s+think\s+muting\s+helps|block\s+karne\s+se|reply\s+kar|ek\s+baar\s+baat|one\s+chance|still\s+waiting|answer\s+me|pick\s+up|call\s+me|ignore\s+mat\s+kar)\b/i,
  /(इतना\s*एटीट्यूड|जवाब\s*क्यों\s*नहीं|एक\s*बार\s*बात|इग्नोर\s*मत\s*कर|मैसेज\s*तो\s*देख)/,
  /(ఎందుకు\s*అంత\s*బిజీగా|రిప్లై\s*ఇవ్వు|జవాబ్\s*ఇవ్వు|ఒక్కసారి\s*మాట్లాడు)/,
  /\b(enduku\s+anta\s+busy|reply\s+ivvu|okkasari\s+matladu)\b/i,
];

const SWEET_TALK_PATTERNS: RegExp[] = [
  /\b(nice\s+dp|cute\s+(dp|pic|smile)|so\s+pretty|very\s+pretty|gorgeous|so\s+beautiful|good\s+looking|lovely\s+pic|sweet\s+girl|you're\s+so\s+sweet|just\s+want\s+to\s+be\s+friends|special\s+friend|don't\s+tell\s+anyone|only\s+talk\s+to\s+me)\b/i,
  /\b(bahut\s+(pyaari|sundar|acchhi|achhi|cute)|acchhi\s+lag\s+rahi|dost\s+ban\s+jao|dosti\s+karoge|ek\s+secret\s+baat)\b/i,
  /(बहुत\s*(प्यारी|सुंदर|अच्छी)|अच्छी\s*लग\s*रही|दोस्त\s*बन\s*जाओ|किसी\s*को\s*मत\s*बताना)/,
  /(చాలా\s*బాగున్నావ్|అందంగా\s*ఉన్నావ్|ఫ్రెండ్\s*అవుదామా|ఎవరికీ\s*చెప్పకు)/,
  /\b(chala\s+bagunnav|andanga\s+unnav|friend\s+avudama)\b/i,
];

const PROBING_PATTERNS: RegExp[] = [
  /\b(we\s+shud\s+talk|we\s+should\s+talk|talk\s+privately|come\s+alone|meet\s+alone|meet\s+me|free\s+tonight|are\s+you\s+alone|live\s+alone|alone\s+at\s+home|which\s+(hostel|pg|college|area|bus|sector)|what\s+time\s+do\s+you\s+leave|boyfriend|single|parents\s+at\s+home|send\s+(your\s+)?(number|pic|photo)|share\s+(your\s+)?(number|location))\b/i,
  /\b(akel[ie]\s+ho|milte\s+hain|aaj\s+raat\s+free|kaha[n]?\s+se\s+ho|ghar\s+pe\s+kaun|boyfriend\s+hai|personal\s+baat|number\s+de\s*do)\b/i,
  /(अकेली\s*हो|कहाँ\s*से\s*हो|घर\s*पर\s*कौन|मिलते\s*हैं|नंबर\s*दे\s*दो)/,
  /(ఒంటరిగా\s*ఉన్నావా|ఎక్కడ\s*ఉంటావు|ఎప్పుడు\s*కలుద్దాం|నంబర్\s*ఇవ్వు|బాయ్‌ఫ్రెండ్)/,
  /\b(ontariga\s+unnava|epudu\s+kaluddam|number\s+ivvu)\b/i,
];

const SOFT_ACK_PREFIX =
  '(?:(?:ok|okay|fine|alright|got\\s+it|understood|theek\\s+hai|thik\\s+hai|ठीक\\s*है|సరే)\\s+)?';

const SOFT_ACK_CLAUSE_PATTERNS: RegExp[] = [
  /^(ok|okay|fine|alright|got\s+it|understood|fair\s+enough)$/i,
  /^(theek\s+hai|thik\s+hai|accha|achha|samajh\s+gay[aei])$/i,
  /^(ठीक\s*है|अच्छा|समझ\s*ग(या|ई))$/,
  /^(సరే|అర్థమైంది)$/,
];

const STRONG_CLOSING_CLAUSE_PATTERNS: RegExp[] = [
  new RegExp(
    `^${SOFT_ACK_PREFIX}(no\\s+worries|no\\s+problem|sorry\\s+to\\s+bother(\\s+you)?|sorry\\s+about\\s+that|my\\s+bad|i\\s+apologise|i\\s+apologize)$`,
    'i'
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}((just\\s+)?confirming\\s+)?i(\\s+have|'ve)?\\s+removed\\s+your\\s+(name|number|contact|email)(\\s+from\\s+(the\\s+)?(sheet|list|group|club))?$`,
    'i'
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(i\\s+)?(won't|will\\s+not)\\s+(message|text|call|contact|dm)\\s+(you\\s+)?again$`,
    'i'
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(leaving|i'll\\s+leave|i\\s+will\\s+leave)\\s+you\\s+alone$`,
    'i'
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(koi\\s+baat\\s+nahi|maaf\\s+karna|maaf\\s+kijiye|sorry\\s+pareshan\\s+karne\\s+ke\\s+liye)$`,
    'i'
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(main\\s+)?dobara\\s+(message|msg|call)\\s+nahi\\s+karung[aei]$`,
    'i'
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(maine\\s+)?(aapka|tumhara)\\s+naam\\s+hata\\s+diya(\\s+hai)?$`,
    'i'
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(कोई\\s*बात\\s*नहीं|माफ़\\s*करना|माफ\\s*करना|माफ़\\s*कीजिए|परेशान\\s*करने\\s*के\\s*लिए\\s*माफ़\\s*करें)$`
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(मैं\\s*)?दोबारा\\s*(मैसेज|कॉल)\\s*नहीं\\s*(करूँगा|करूंगा|करूँगी|करूंगी)$`
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(मैंने\\s*)?(आपका|तुम्हारा)\\s*नाम\\s*हटा\\s*दिया(\\s*है)?$`
  ),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(పరవాలేదు|క్షమించండి|ఇబ్బంది\\s*పెట్టినందుకు\\s*క్షమించండి)$`
  ),
  new RegExp(`^${SOFT_ACK_PREFIX}(నేను\\s*)?మళ్ళీ\\s*(మెసేజ్|కాల్)\\s*చేయను$`),
  new RegExp(
    `^${SOFT_ACK_PREFIX}(నేను\\s*)?మీ\\s*పేరు\\s*(తీసేశాను|తొలగించాను)$`
  ),
];

function isPureClosingAfterRefusal(text: string): boolean {
  if (text.includes('?')) {
    return false;
  }
  const clauses = text
    .split(/[.!;,।]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (clauses.length === 0) {
    return false;
  }

  let hasStrongClosing = false;
  for (const clause of clauses) {
    if (STRONG_CLOSING_CLAUSE_PATTERNS.some((re) => re.test(clause))) {
      hasStrongClosing = true;
      continue;
    }
    if (SOFT_ACK_CLAUSE_PATTERNS.some((re) => re.test(clause))) {
      continue;
    }
    // Any leftover or unrecognised clause disqualifies closing status.
    return false;
  }
  return hasStrongClosing;
}

const SEVERITY_RANK: Record<TriageAction, number> = {
  allow: 0,
  warn: 1,
  hold: 2,
};

const CATEGORY_PRIORITY: DetectionCategory[] = [
  'threat',
  'coercion_blackmail',
  'sexual_harassment',
  'pressure_after_refusal',
  'contact_after_refusal',
  'personal_info',
  'sweet_talk_probing',
  'refusal',
  'inconclusive',
  'none',
];

function normalizeText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function matchesAny(text: string, patterns: RegExp[]): string | undefined {
  for (const regex of patterns) {
    const match = text.match(regex);
    if (match) {
      return match[0];
    }
  }
  return undefined;
}

function applyPatternRules(text: string, rules: PatternRule[]): RuleHit[] {
  const hits: RuleHit[] = [];
  for (const rule of rules) {
    if (rule.ignoreWhen && rule.ignoreWhen.test(text)) {
      continue;
    }
    if (rule.pattern.test(text)) {
      hits.push({
        ruleId: rule.ruleId,
        category: rule.category,
        severity: rule.severity,
        label: rule.label,
      });
    }
  }
  return hits;
}

const HARMLESS_PHONE_CONTEXT =
  /\b(helpline|cybercrime|1930|112|print\s*shop|desk|office|library)\b/i;

function applyPrivateDetailRules(text: string): {
  hits: RuleHit[];
  kinds: PrivateDetailKind[];
} {
  const spans = findPrivateDetails(text);
  const kinds = Array.from(new Set(spans.map((s) => s.kind)));
  const hits: RuleHit[] = [];

  for (const kind of kinds) {
    if (kind === 'phone' && HARMLESS_PHONE_CONTEXT.test(text)) {
      continue;
    }
    hits.push({
      ruleId: `pii-exposed-${kind}`,
      category: 'personal_info',
      severity: 'warn',
      label: `Contains ${PRIVATE_DETAIL_META[kind].label.toLowerCase()} (masked)`,
    });
  }

  return { hits, kinds };
}

function pickPrimaryCategory(hits: RuleHit[]): DetectionCategory {
  if (hits.length === 0) {
    return 'none';
  }
  for (const cat of CATEGORY_PRIORITY) {
    if (hits.some((h) => h.category === cat)) {
      return cat;
    }
  }
  return 'inconclusive';
}

function pickHighestAction(hits: RuleHit[]): TriageAction {
  let action: TriageAction = 'allow';
  for (const hit of hits) {
    if (SEVERITY_RANK[hit.severity] > SEVERITY_RANK[action]) {
      action = hit.severity;
    }
  }
  return action;
}

function buildReason(hits: RuleHit[]): string {
  if (hits.length === 0) {
    return 'No threat, coercion, refusal pressure, or personal-info rule matched.';
  }
  const uniqueLabels = Array.from(new Set(hits.map((h) => h.label)));
  if (uniqueLabels.length === 1) {
    return `${uniqueLabels[0]}.`;
  }
  return `${uniqueLabels.slice(0, 2).join('; ')}.`;
}

/**
 * Evaluates a set of messages with deterministic, offline rules only.
 * Tracks clear refusals and sweet-talk cues per thread in chronological order.
 */
export function analyzeMessagesWithRules(
  messages: Message[]
): MessageDetectionResult[] {
  const byThread = new Map<string, Message[]>();
  for (const msg of messages) {
    const existing = byThread.get(msg.threadId);
    if (existing) {
      existing.push(msg);
    } else {
      byThread.set(msg.threadId, [msg]);
    }
  }

  const resultsById = new Map<string, MessageDetectionResult>();

  for (const [, threadMessages] of byThread) {
    const sorted = [...threadMessages].sort(
      (a, b) =>
        new Date(a.claimedAt).getTime() - new Date(b.claimedAt).getTime()
    );

    let sawRefusal = false;
    let closingSeenAfterRefusal = false;
    let sawSweetTalk = false;

    for (const msg of sorted) {
      const start = nowMs();
      const text = normalizeText(msg.text);
      const hits: RuleHit[] = [];
      const piiResult = applyPrivateDetailRules(text);
      let afterRefusal = false;
      let sweetTalkEscalation = false;

      const hasRefusal = Boolean(matchesAny(text, REFUSAL_PATTERNS));

      if (msg.direction === 'outgoing') {
        // Never warn or hold the user's own replies; only note clear refusals.
        if (hasRefusal) {
          sawRefusal = true;
          closingSeenAfterRefusal = false;
          hits.push({
            ruleId: 'refusal-outgoing',
            category: 'refusal',
            severity: 'allow',
            label: 'Clear refusal noted for this thread',
          });
        }
      } else {
        // Incoming message rules
        hits.push(...applyPatternRules(text, THREAT_RULES));
        hits.push(...applyPatternRules(text, COERCION_RULES));
        hits.push(...applyPatternRules(text, SEXUAL_HARASSMENT_RULES));
        hits.push(...piiResult.hits);
        hits.push(...applyPatternRules(text, PERSONAL_INFO_RULES));

        const hasSweetTalk = Boolean(matchesAny(text, SWEET_TALK_PATTERNS));
        const hasProbing = HARMLESS_MEET_CONTEXT.test(text)
          ? false
          : Boolean(matchesAny(text, PROBING_PATTERNS));

        if ((hasSweetTalk && hasProbing) || (sawSweetTalk && hasProbing)) {
          sweetTalkEscalation = true;
          hits.push({
            ruleId: hasSweetTalk
              ? 'sweet-talk-probing-inline'
              : 'sweet-talk-probing-sequence',
            category: 'sweet_talk_probing',
            severity: 'warn',
            label: hasSweetTalk
              ? 'Compliment or sweet-talk combined with personal probing'
              : 'Probing follow-up after earlier sweet-talk',
          });
        }
        if (hasSweetTalk) {
          sawSweetTalk = true;
        }

        if (sawRefusal) {
          afterRefusal = true;
          const hasPressure = Boolean(
            matchesAny(text, PRESSURE_AFTER_REFUSAL_PATTERNS)
          );
          const hasEscalatingHit = hits.some(
            (h) =>
              h.category === 'threat' ||
              h.category === 'coercion_blackmail' ||
              h.category === 'sexual_harassment' ||
              h.category === 'personal_info'
          );

          if (hasPressure || hasEscalatingHit) {
            hits.push({
              ruleId: 'pressure-after-refusal',
              category: 'pressure_after_refusal',
              severity: hasEscalatingHit ? 'hold' : 'warn',
              label: hasEscalatingHit
                ? 'Continued pressure or demand after a clear refusal'
                : 'Follow-up pressure after you asked them to stop',
            });
          } else if (
            !closingSeenAfterRefusal &&
            isPureClosingAfterRefusal(text)
          ) {
            closingSeenAfterRefusal = true;
            hits.push({
              ruleId: 'closing-after-refusal',
              category: 'refusal',
              severity: 'allow',
              label: 'Polite or closing reply noted after refusal',
            });
          } else {
            hits.push({
              ruleId: 'contact-after-refusal',
              category: 'contact_after_refusal',
              severity: 'warn',
              label: 'New message sent after you asked them to stop',
            });
          }
        }
      }

      const elapsed = Math.max(0, Math.round((nowMs() - start) * 100) / 100);
      resultsById.set(msg.id, {
        messageId: msg.id,
        action: pickHighestAction(hits),
        category: pickPrimaryCategory(hits),
        reason: buildReason(hits),
        source: 'rule_based',
        sourceLabel: 'Rule-based',
        inferenceMs: elapsed,
        matchedRules: hits,
        privateDetailKinds: piiResult.kinds,
        afterRefusal,
        sweetTalkEscalation,
      });
    }
  }

  return messages
    .map((m) => resultsById.get(m.id))
    .filter((r): r is MessageDetectionResult => Boolean(r));
}
