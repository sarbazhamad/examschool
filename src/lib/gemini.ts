import { GoogleGenAI } from '@google/genai';
import type {
  DifficultyLevel,
  Question,
  QuestionType,
  RubricCriterion,
} from '../types/schema.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server (Settings > Secrets).');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface GeneratedDraftQuestion {
  type: QuestionType;
  difficulty: DifficultyLevel;
  points: number;
  stem: string;
  passageTitle?: string;
  passage?: string;
  options?: { id: string; text: string }[];
  correctOptionIds?: string[];
  correctBoolean?: boolean;
  acceptedAnswers?: string[];
  matchingPairs?: { id: string; left: string; right: string }[];
  rubric?: RubricCriterion[];
  explanation?: string;
  tags?: string[];
}

export async function generateDraftQuestionsWithAI(params: {
  subjectName: string;
  topic: string;
  questionType: QuestionType;
  difficulty: DifficultyLevel;
  count: number;
  language: string;
  includePassage?: boolean;
}): Promise<GeneratedDraftQuestion[]> {
  const ai = getGeminiClient();
  const safeCount = Math.min(8, Math.max(1, Number(params.count) || 3));
  const langLabel =
    params.language === 'ckb'
      ? 'Kurdish (Sorani)'
      : params.language === 'kmr'
        ? 'Kurdish (Kurmanji)'
        : params.language === 'ar'
          ? 'Arabic'
          : 'English';

  const systemInstruction =
    `You are an expert academic assessment author. Generate ${safeCount} high-quality exam questions in ${langLabel} for the subject "${params.subjectName}" on topic "${params.topic}". ` +
    `Question type MUST be "${params.questionType}" and difficulty "${params.difficulty}". ` +
    `For mcq_single or mcq_multi, provide 4 options with ids "o1","o2","o3","o4" and matching correctOptionIds. ` +
    `For true_false, set correctBoolean. For fill_blank, set acceptedAnswers (1-3 valid variants). ` +
    `For matching, provide 3-4 matchingPairs with ids "p1","p2","p3". ` +
    `For short_answer or long_essay, provide 2-4 rubric criteria whose maxPoints sum to total points (e.g. 5 or 10). ` +
    `${params.includePassage ? 'Include a shared passageTitle and passage reading/case-study excerpt on each question.' : ''} ` +
    `Use LaTeX $...$ when writing math equations. Return strictly valid JSON matching the schema.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    system_instruction: systemInstruction,
    input: `Create ${safeCount} ${params.difficulty} ${params.questionType} questions about "${params.topic}" for "${params.subjectName}".`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            stem: { type: 'string' },
            passageTitle: { type: 'string' },
            passage: { type: 'string' },
            points: { type: 'number' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  text: { type: 'string' },
                },
                required: ['id', 'text'],
              },
            },
            correctOptionIds: {
              type: 'array',
              items: { type: 'string' },
            },
            correctBoolean: { type: 'boolean' },
            acceptedAnswers: {
              type: 'array',
              items: { type: 'string' },
            },
            matchingPairs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  left: { type: 'string' },
                  right: { type: 'string' },
                },
                required: ['id', 'left', 'right'],
              },
            },
            rubric: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  title: { type: 'string' },
                  maxPoints: { type: 'number' },
                  description: { type: 'string' },
                },
                required: ['id', 'title', 'maxPoints', 'description'],
              },
            },
            explanation: { type: 'string' },
            tags: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          required: ['stem', 'points', 'explanation'],
        },
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '[]';
  const parsed = JSON.parse(rawText) as Array<Partial<Question>>;
  if (!Array.isArray(parsed)) return [];

  return parsed.map((item) => ({
    type: params.questionType,
    difficulty: params.difficulty,
    points: Number(item.points) > 0 ? Number(item.points) : params.questionType === 'long_essay' ? 10 : 2,
    stem: String(item.stem || '').trim(),
    passageTitle: item.passageTitle ? String(item.passageTitle).trim() : undefined,
    passage: item.passage ? String(item.passage).trim() : undefined,
    options: Array.isArray(item.options) ? item.options : undefined,
    correctOptionIds: Array.isArray(item.correctOptionIds) ? item.correctOptionIds : undefined,
    correctBoolean: typeof item.correctBoolean === 'boolean' ? item.correctBoolean : undefined,
    acceptedAnswers: Array.isArray(item.acceptedAnswers) ? item.acceptedAnswers : undefined,
    matchingPairs: Array.isArray(item.matchingPairs) ? item.matchingPairs : undefined,
    rubric: Array.isArray(item.rubric) ? item.rubric : undefined,
    explanation: item.explanation ? String(item.explanation).trim() : undefined,
    tags: Array.isArray(item.tags) && item.tags.length > 0 ? item.tags : [params.topic.trim()],
  }));
}

export interface SuggestedGradingResult {
  suggestedScore: number;
  rubricScores: Record<string, number>;
  feedback: string;
}

export async function suggestManualGradingWithAI(params: {
  questionStem: string;
  maxPoints: number;
  rubric?: RubricCriterion[];
  referenceNotes?: string;
  studentAnswer: string;
  language: string;
}): Promise<SuggestedGradingResult> {
  const ai = getGeminiClient();
  const langLabel =
    params.language === 'ckb'
      ? 'Kurdish (Sorani)'
      : params.language === 'kmr'
        ? 'Kurdish (Kurmanji)'
        : params.language === 'ar'
          ? 'Arabic'
          : 'English';

  const rubricSummary =
    params.rubric && params.rubric.length > 0
      ? params.rubric
          .map((c) => `- id="${c.id}" | title="${c.title}" | maxPoints=${c.maxPoints} | desc="${c.description}"`)
          .join('\n')
      : `No formal rubric provided. Grade holistically out of ${params.maxPoints} points.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    system_instruction:
      `You are a fair, constructive university/school grading assistant. Evaluate the student's written response strictly against the question, reference notes, and rubric. ` +
      `Write constructive feedback in ${langLabel}. Never exceed maxPoints (${params.maxPoints}) or each criterion's maxPoints.`,
    input:
      `Question (max ${params.maxPoints} pts): ${params.questionStem}\n` +
      (params.referenceNotes ? `Reference Answer/Explanation: ${params.referenceNotes}\n` : '') +
      `Rubric:\n${rubricSummary}\n\n` +
      `Student Answer:\n${params.studentAnswer || '(blank)'}`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          suggestedScore: { type: 'number' },
          criterionScores: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                score: { type: 'number' },
              },
              required: ['id', 'score'],
            },
          },
          feedback: { type: 'string' },
        },
        required: ['suggestedScore', 'feedback'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(rawText) as {
    suggestedScore?: number;
    criterionScores?: { id: string; score: number }[];
    feedback?: string;
  };

  const rubricScores: Record<string, number> = {};
  if (params.rubric && params.rubric.length > 0 && Array.isArray(parsed.criterionScores)) {
    for (const c of params.rubric) {
      const hit = parsed.criterionScores.find((x) => x.id === c.id);
      const val = hit ? Math.max(0, Math.min(c.maxPoints, Number(hit.score) || 0)) : 0;
      rubricScores[c.id] = Math.round(val * 2) / 2;
    }
  }
  const rubricSum =
    Object.keys(rubricScores).length > 0
      ? Object.values(rubricScores).reduce((a, b) => a + b, 0)
      : Number(parsed.suggestedScore) || 0;

  return {
    suggestedScore: Math.max(0, Math.min(params.maxPoints, Math.round(rubricSum * 2) / 2)),
    rubricScores,
    feedback: String(parsed.feedback || '').trim(),
  };
}

export interface MistakeExplanationResult {
  keyConcept: string;
  explanation: string;
  studyTip: string;
}

export async function explainMistakeWithAI(params: {
  subjectName: string;
  questionStem: string;
  studentAnswer: string;
  correctAnswer: string;
  existingExplanation?: string;
  language: string;
}): Promise<MistakeExplanationResult> {
  const ai = getGeminiClient();
  const langLabel =
    params.language === 'ckb'
      ? 'Kurdish (Sorani)'
      : params.language === 'kmr'
        ? 'Kurdish (Kurmanji)'
        : params.language === 'ar'
          ? 'Arabic'
          : 'English';

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      `You are a patient, encouraging academic tutor for "${params.subjectName}". ` +
      `Explain clearly in ${langLabel} why the student's answer was incorrect and how to arrive at the correct answer. ` +
      `Keep it concise, accurate, and easy to study from. Use LaTeX $...$ for math expressions if needed.`,
    input:
      `Question: ${params.questionStem}\n` +
      `Student Answer: ${params.studentAnswer || '(blank)'}\n` +
      `Correct Answer: ${params.correctAnswer || '(see explanation)'}\n` +
      (params.existingExplanation ? `Teacher Notes: ${params.existingExplanation}\n` : ''),
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          keyConcept: { type: 'string' },
          explanation: { type: 'string' },
          studyTip: { type: 'string' },
        },
        required: ['keyConcept', 'explanation', 'studyTip'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(rawText) as Partial<MistakeExplanationResult>;
  return {
    keyConcept: String(parsed.keyConcept || '').trim(),
    explanation: String(parsed.explanation || '').trim(),
    studyTip: String(parsed.studyTip || '').trim(),
  };
}

export interface ExamBlueprintResult {
  suggestedTitle: string;
  durationMinutes: number;
  summary: string;
  questions: GeneratedDraftQuestion[];
}

export async function generateExamBlueprintWithAI(params: {
  subjectName: string;
  goalAndTopics: string;
  totalMarks: number;
  questionCount: number;
  language: string;
}): Promise<ExamBlueprintResult> {
  const ai = getGeminiClient();
  const safeCount = Math.min(12, Math.max(3, Number(params.questionCount) || 6));
  const safeMarks = Math.max(safeCount, Math.min(200, Number(params.totalMarks) || 40));
  const langLabel =
    params.language === 'ckb'
      ? 'Kurdish (Sorani)'
      : params.language === 'kmr'
        ? 'Kurdish (Kurmanji)'
        : params.language === 'ar'
          ? 'Arabic'
          : 'English';

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    system_instruction:
      `You are an expert curriculum and exam designer. Build a balanced multi-type exam blueprint in ${langLabel} ` +
      `for subject "${params.subjectName}". Generate exactly ${safeCount} questions mixing mcq_single, true_false, and short_answer ` +
      `across easy, medium, and hard difficulties so that their points sum to ${safeMarks}. ` +
      `For mcq_single include 4 options (ids "o1","o2","o3","o4") and correctOptionIds. ` +
      `For true_false include correctBoolean. For short_answer include 2-3 rubric criteria whose maxPoints sum to points. ` +
      `Use LaTeX $...$ for math when helpful. Return strictly valid JSON matching the schema.`,
    input:
      `Goal & Syllabus Topics: ${params.goalAndTopics}\n` +
      `Total Marks: ${safeMarks}\n` +
      `Question Count: ${safeCount}`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          suggestedTitle: { type: 'string' },
          durationMinutes: { type: 'number' },
          summary: { type: 'string' },
          questions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['mcq_single', 'true_false', 'short_answer'] },
                difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
                points: { type: 'number' },
                stem: { type: 'string' },
                options: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      text: { type: 'string' },
                    },
                    required: ['id', 'text'],
                  },
                },
                correctOptionIds: {
                  type: 'array',
                  items: { type: 'string' },
                },
                correctBoolean: { type: 'boolean' },
                rubric: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      title: { type: 'string' },
                      maxPoints: { type: 'number' },
                      description: { type: 'string' },
                    },
                    required: ['id', 'title', 'maxPoints', 'description'],
                  },
                },
                explanation: { type: 'string' },
                tags: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['type', 'difficulty', 'points', 'stem', 'explanation'],
            },
          },
        },
        required: ['suggestedTitle', 'durationMinutes', 'summary', 'questions'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(rawText) as Partial<ExamBlueprintResult>;
  const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
  return {
    suggestedTitle: String(parsed.suggestedTitle || `${params.subjectName} Exam`).trim(),
    durationMinutes: Math.max(10, Math.min(240, Number(parsed.durationMinutes) || 60)),
    summary: String(parsed.summary || '').trim(),
    questions: rawQuestions.map((item) => {
      const qType: QuestionType =
        item.type === 'true_false' || item.type === 'short_answer' ? item.type : 'mcq_single';
      const diff: DifficultyLevel =
        item.difficulty === 'easy' || item.difficulty === 'hard' ? item.difficulty : 'medium';
      return {
        type: qType,
        difficulty: diff,
        points: Number(item.points) > 0 ? Number(item.points) : 5,
        stem: String(item.stem || '').trim(),
        options: Array.isArray(item.options) ? item.options : undefined,
        correctOptionIds: Array.isArray(item.correctOptionIds) ? item.correctOptionIds : undefined,
        correctBoolean: typeof item.correctBoolean === 'boolean' ? item.correctBoolean : undefined,
        rubric: Array.isArray(item.rubric) ? item.rubric : undefined,
        explanation: item.explanation ? String(item.explanation).trim() : undefined,
        tags: Array.isArray(item.tags) ? item.tags : [],
      };
    }),
  };
}

export interface StudyPlanDay {
  day: number;
  title: string;
  focusTopic: string;
  tasks: string[];
  estimatedMinutes: number;
}

export interface StudyPlanResult {
  summary: string;
  priorityTopics: string[];
  days: StudyPlanDay[];
  examDayTip: string;
}

export async function generateStudyPlanWithAI(params: {
  weakTopics: { topic: string; subjectName: string; missCount: number }[];
  mistakeSnippets: string[];
  daysAvailable: number;
  language: string;
}): Promise<StudyPlanResult> {
  const ai = getGeminiClient();
  const safeDays = Math.min(7, Math.max(2, Number(params.daysAvailable) || 5));
  const langLabel =
    params.language === 'ckb'
      ? 'Kurdish (Sorani)'
      : params.language === 'kmr'
        ? 'Kurdish (Kurmanji)'
        : params.language === 'ar'
          ? 'Arabic'
          : 'English';

  const weakSummary = params.weakTopics
    .slice(0, 10)
    .map((w) => `- ${w.subjectName} / ${w.topic} (${w.missCount} misses)`)
    .join('\n');
  const snippets = params.mistakeSnippets.slice(0, 8).map((s) => `- ${s}`).join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    system_instruction:
      `You are an expert academic study coach. Create a practical, encouraging ${safeDays}-day personalized study plan in ${langLabel} ` +
      `focused directly on the student's weak topics and missed exam questions. ` +
      `Each day should have 2-4 concrete, actionable study tasks and realistic estimatedMinutes (25-90). ` +
      `Return strictly valid JSON matching the schema.`,
    input:
      `Weak Topics:\n${weakSummary || '- General review'}\n\n` +
      `Recent Missed Questions:\n${snippets || '- None specified'}\n\n` +
      `Plan Duration: ${safeDays} days`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          priorityTopics: {
            type: 'array',
            items: { type: 'string' },
          },
          days: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                day: { type: 'number' },
                title: { type: 'string' },
                focusTopic: { type: 'string' },
                tasks: {
                  type: 'array',
                  items: { type: 'string' },
                },
                estimatedMinutes: { type: 'number' },
              },
              required: ['day', 'title', 'focusTopic', 'tasks', 'estimatedMinutes'],
            },
          },
          examDayTip: { type: 'string' },
        },
        required: ['summary', 'priorityTopics', 'days', 'examDayTip'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(rawText) as Partial<StudyPlanResult>;
  return {
    summary: String(parsed.summary || '').trim(),
    priorityTopics: Array.isArray(parsed.priorityTopics)
      ? parsed.priorityTopics.map((x) => String(x).trim()).filter(Boolean)
      : [],
    days: Array.isArray(parsed.days)
      ? parsed.days.map((d, idx) => ({
          day: Number(d.day) > 0 ? Number(d.day) : idx + 1,
          title: String(d.title || `Day ${idx + 1}`).trim(),
          focusTopic: String(d.focusTopic || '').trim(),
          tasks: Array.isArray(d.tasks) ? d.tasks.map((x) => String(x).trim()).filter(Boolean) : [],
          estimatedMinutes: Math.max(15, Math.min(180, Number(d.estimatedMinutes) || 45)),
        }))
      : [],
    examDayTip: String(parsed.examDayTip || '').trim(),
  };
}

export async function generateMcqDistractorsWithAI(params: {
  subjectName: string;
  questionStem: string;
  correctOption: string;
  existingOptions?: string[];
  count?: number;
  language: string;
}): Promise<string[]> {
  const ai = getGeminiClient();
  const safeCount = Math.min(4, Math.max(1, Number(params.count) || 3));
  const langLabel =
    params.language === 'ckb'
      ? 'Kurdish (Sorani)'
      : params.language === 'kmr'
        ? 'Kurdish (Kurmanji)'
        : params.language === 'ar'
          ? 'Arabic'
          : 'English';

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      `You are an assessment specialist for "${params.subjectName}". Generate ${safeCount} plausible, academically realistic ` +
      `wrong answer distractors in ${langLabel} for a multiple-choice question. Avoid duplicates, "all/none of the above", ` +
      `or obviously silly choices. Match the length, style, and LaTeX $...$ notation of the correct answer. ` +
      `Return strictly valid JSON matching the schema.`,
    input:
      `Question Stem: ${params.questionStem}\n` +
      `Correct Option: ${params.correctOption}\n` +
      (params.existingOptions && params.existingOptions.length > 0
        ? `Avoid duplicating: ${params.existingOptions.join(' | ')}\n`
        : ''),
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          distractors: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['distractors'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(rawText) as { distractors?: unknown[] };
  if (!Array.isArray(parsed.distractors)) return [];
  return parsed.distractors
    .map((d) => String(d || '').trim())
    .filter(Boolean)
    .slice(0, safeCount);
}

export interface TranslatedQuestionResult {
  stem: string;
  passageTitle?: string;
  passage?: string;
  options?: { id: string; text: string }[];
  acceptedAnswers?: string[];
  matchingPairs?: { id: string; left: string; right: string }[];
  explanation?: string;
}

export async function translateQuestionWithAI(params: {
  stem: string;
  passageTitle?: string;
  passage?: string;
  options?: { id: string; text: string }[];
  acceptedAnswers?: string[];
  matchingPairs?: { id: string; left: string; right: string }[];
  explanation?: string;
  targetLanguage: 'ckb' | 'kmr' | 'ar' | 'en';
}): Promise<TranslatedQuestionResult> {
  const ai = getGeminiClient();
  const langLabel =
    params.targetLanguage === 'ckb'
      ? 'Kurdish (Sorani, Arabic script)'
      : params.targetLanguage === 'kmr'
        ? 'Kurdish (Kurmanji, Latin script)'
        : params.targetLanguage === 'ar'
          ? 'Arabic'
          : 'English';

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      `You are an accurate academic translator. Translate all provided exam question fields into ${langLabel}. ` +
      `CRITICAL: Preserve all LaTeX formulas ($...$ or $$...$$), variable symbols, numbers, and object IDs exactly unchanged. ` +
      `Keep arrays aligned with the exact same ids and order. Return strictly valid JSON matching the schema.`,
    input: JSON.stringify({
      stem: params.stem,
      passageTitle: params.passageTitle || undefined,
      passage: params.passage || undefined,
      options: params.options || undefined,
      acceptedAnswers: params.acceptedAnswers || undefined,
      matchingPairs: params.matchingPairs || undefined,
      explanation: params.explanation || undefined,
    }),
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          stem: { type: 'string' },
          passageTitle: { type: 'string' },
          passage: { type: 'string' },
          options: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                text: { type: 'string' },
              },
              required: ['id', 'text'],
            },
          },
          acceptedAnswers: {
            type: 'array',
            items: { type: 'string' },
          },
          matchingPairs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                left: { type: 'string' },
                right: { type: 'string' },
              },
              required: ['id', 'left', 'right'],
            },
          },
          explanation: { type: 'string' },
        },
        required: ['stem'],
      },
    },
  });

  const rawText = interaction.output_text?.trim() || '{}';
  const parsed = JSON.parse(rawText) as Partial<TranslatedQuestionResult>;
  return {
    stem: String(parsed.stem || params.stem).trim(),
    passageTitle: params.passageTitle ? String(parsed.passageTitle || params.passageTitle).trim() : undefined,
    passage: params.passage ? String(parsed.passage || params.passage).trim() : undefined,
    options:
      params.options && Array.isArray(parsed.options)
        ? params.options.map((orig, idx) => ({
            id: orig.id,
            text: String(parsed.options?.[idx]?.text || orig.text).trim(),
          }))
        : params.options,
    acceptedAnswers:
      params.acceptedAnswers && Array.isArray(parsed.acceptedAnswers)
        ? parsed.acceptedAnswers.map((a) => String(a || '').trim()).filter(Boolean)
        : params.acceptedAnswers,
    matchingPairs:
      params.matchingPairs && Array.isArray(parsed.matchingPairs)
        ? params.matchingPairs.map((orig, idx) => ({
            id: orig.id,
            left: String(parsed.matchingPairs?.[idx]?.left || orig.left).trim(),
            right: String(parsed.matchingPairs?.[idx]?.right || orig.right).trim(),
          }))
        : params.matchingPairs,
    explanation: params.explanation ? String(parsed.explanation || params.explanation).trim() : undefined,
  };
}
