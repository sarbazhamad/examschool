import {
  Exam,
  Question,
  StudentAnswer,
  Submission,
} from '../types/schema';

export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = arr[i];
    arr[i] = arr[j];
    arr[j] = temp;
  }
  return arr;
}

export function selectQuestionsForAttempt(
  exam: Exam,
  allQuestions: Question[]
): { orderedQuestionIds: string[]; optionOrderMap: Record<string, string[]> } {
  const poolSet = new Set(exam.questionIds);
  let candidateQuestions = allQuestions.filter((q) =>
    poolSet.size > 0 ? poolSet.has(q.id) : q.subjectId === exam.subjectId
  );

  if (exam.blueprintTags && exam.blueprintTags.length > 0 && exam.selectionMode === 'pool_by_difficulty') {
    const tagSet = new Set(exam.blueprintTags.map((t) => t.trim().toLowerCase()).filter(Boolean));
    const tagMatched = candidateQuestions.filter((q) =>
      (q.tags || []).some((t) => tagSet.has(t.trim().toLowerCase()))
    );
    if (tagMatched.length > 0) {
      candidateQuestions = tagMatched;
    }
  }

  let selected: Question[] = [];
  if (exam.selectionMode === 'pool_by_difficulty' && exam.poolConfig) {
    const easy = shuffleArray(candidateQuestions.filter((q) => q.difficulty === 'easy')).slice(
      0,
      exam.poolConfig.easy
    );
    const medium = shuffleArray(candidateQuestions.filter((q) => q.difficulty === 'medium')).slice(
      0,
      exam.poolConfig.medium
    );
    const hard = shuffleArray(candidateQuestions.filter((q) => q.difficulty === 'hard')).slice(
      0,
      exam.poolConfig.hard
    );
    selected = [...easy, ...medium, ...hard];
    if (selected.length === 0) {
      selected = candidateQuestions;
    }
  } else {
    // Preserve configured order from exam.questionIds if fixed
    const byId = new Map(candidateQuestions.map((q) => [q.id, q]));
    selected = exam.questionIds
      .map((id) => byId.get(id))
      .filter((q): q is Question => Boolean(q));
  }

  if (exam.shuffleQuestions) {
    selected = shuffleArray(selected);
  }

  const optionOrderMap: Record<string, string[]> = {};
  for (const q of selected) {
    if (q.options && q.options.length > 0) {
      const optIds = q.options.map((o) => o.id);
      optionOrderMap[q.id] = exam.shuffleOptions ? shuffleArray(optIds) : optIds;
    }
  }

  return {
    orderedQuestionIds: selected.map((q) => q.id),
    optionOrderMap,
  };
}

export function isManualQuestion(type: Question['type']): boolean {
  return type === 'short_answer' || type === 'long_essay';
}

export function evaluateAutoQuestion(
  question: Question,
  answer: StudentAnswer | undefined,
  negativePenalty: number
): { earned: number; isAttempted: boolean; isCorrect: boolean } {
  if (!answer) {
    return { earned: 0, isAttempted: false, isCorrect: false };
  }

  switch (question.type) {
    case 'mcq_single': {
      const selected = answer.selectedOptionIds || [];
      if (selected.length === 0) {
        return { earned: 0, isAttempted: false, isCorrect: false };
      }
      const correctId = question.correctOptionIds?.[0];
      if (selected[0] === correctId) {
        return { earned: question.points, isAttempted: true, isCorrect: true };
      }
      return {
        earned: -Math.abs(negativePenalty),
        isAttempted: true,
        isCorrect: false,
      };
    }

    case 'mcq_multi': {
      const selected = new Set(answer.selectedOptionIds || []);
      if (selected.size === 0) {
        return { earned: 0, isAttempted: false, isCorrect: false };
      }
      const correct = new Set(question.correctOptionIds || []);
      if (correct.size === 0) {
        return { earned: 0, isAttempted: true, isCorrect: false };
      }
      const exactMatch =
        selected.size === correct.size && [...correct].every((id) => selected.has(id));
      if (exactMatch) {
        return { earned: question.points, isAttempted: true, isCorrect: true };
      }
      // Partial credit minus incorrect selections, clamped to >= -negativePenalty
      let rightHits = 0;
      let wrongHits = 0;
      for (const id of selected) {
        if (correct.has(id)) rightHits++;
        else wrongHits++;
      }
      if (wrongHits === 0 && rightHits > 0) {
        const partial = Number(((rightHits / correct.size) * question.points).toFixed(2));
        return { earned: partial, isAttempted: true, isCorrect: false };
      }
      return {
        earned: -Math.abs(negativePenalty),
        isAttempted: true,
        isCorrect: false,
      };
    }

    case 'true_false': {
      if (typeof answer.booleanAnswer !== 'boolean') {
        return { earned: 0, isAttempted: false, isCorrect: false };
      }
      if (answer.booleanAnswer === question.correctBoolean) {
        return { earned: question.points, isAttempted: true, isCorrect: true };
      }
      return {
        earned: -Math.abs(negativePenalty),
        isAttempted: true,
        isCorrect: false,
      };
    }

    case 'fill_blank': {
      const raw = (answer.textAnswer || '').trim().toLowerCase();
      if (!raw) {
        return { earned: 0, isAttempted: false, isCorrect: false };
      }
      const accepted = (question.acceptedAnswers || []).map((a) => a.trim().toLowerCase());
      if (accepted.includes(raw)) {
        return { earned: question.points, isAttempted: true, isCorrect: true };
      }
      return { earned: 0, isAttempted: true, isCorrect: false };
    }

    case 'matching': {
      const pairs = question.matchingPairs || [];
      const selections = answer.matchingSelections || {};
      const answeredCount = Object.values(selections).filter(Boolean).length;
      if (answeredCount === 0) {
        return { earned: 0, isAttempted: false, isCorrect: false };
      }
      let correctCount = 0;
      for (const p of pairs) {
        if (selections[p.id] === p.right) {
          correctCount++;
        }
      }
      const earned =
        pairs.length > 0
          ? Number(((correctCount / pairs.length) * question.points).toFixed(2))
          : 0;
      return {
        earned,
        isAttempted: true,
        isCorrect: correctCount === pairs.length,
      };
    }

    default:
      return { earned: 0, isAttempted: Boolean(answer.textAnswer?.trim()), isCorrect: false };
  }
}

export function finalizeSubmissionScores(
  submission: Submission,
  exam: Exam,
  allQuestions: Question[]
): Submission {
  const curve = Number(exam.curvePoints || 0);

  if (submission.isPaperEntry) {
    const maxPossibleScore = Math.max(0, Number(submission.maxPossibleScore || 0));
    const baseScore = Number((submission.autoScore + submission.manualScore).toFixed(2));
    const curved = maxPossibleScore > 0
      ? Math.min(maxPossibleScore, Math.max(0, Number((baseScore + curve).toFixed(2))))
      : Math.max(0, Number((baseScore + curve).toFixed(2)));
    const totalScore =
      submission.appeal?.status === 'approved' &&
      typeof submission.appeal.adjustedTotalScore === 'number'
        ? maxPossibleScore > 0
          ? Math.min(maxPossibleScore, Math.max(0, submission.appeal.adjustedTotalScore))
          : Math.max(0, submission.appeal.adjustedTotalScore)
        : curved;
    const percentage =
      maxPossibleScore > 0
        ? Number(((totalScore / maxPossibleScore) * 100).toFixed(1))
        : 0;
    const passed = percentage >= exam.passingScorePercent;
    return {
      ...submission,
      totalScore,
      percentage,
      passed,
      status: 'graded',
    };
  }

  const qMap = new Map(allQuestions.map((q) => [q.id, q]));
  let autoScore = 0;
  let manualScore = 0;
  let maxPossibleScore = 0;
  let hasUngradedManual = false;

  for (const qId of submission.orderedQuestionIds) {
    const q = qMap.get(qId);
    if (!q) continue;
    maxPossibleScore += q.points;

    if (isManualQuestion(q.type)) {
      const mg = submission.manualGrades[qId];
      if (mg) {
        manualScore += mg.score;
      } else {
        hasUngradedManual = true;
      }
    } else {
      const result = evaluateAutoQuestion(
        q,
        submission.answers[qId],
        exam.negativeMarkingPenalty
      );
      autoScore += result.earned;
    }
  }

  autoScore = Math.max(0, Number(autoScore.toFixed(2)));
  manualScore = Number(manualScore.toFixed(2));
  const rawCurved = Number((autoScore + manualScore + curve).toFixed(2));
  const curvedTotal =
    maxPossibleScore > 0
      ? Math.min(maxPossibleScore, Math.max(0, rawCurved))
      : Math.max(0, rawCurved);
  const totalScore =
    submission.appeal?.status === 'approved' &&
    typeof submission.appeal.adjustedTotalScore === 'number'
      ? maxPossibleScore > 0
        ? Math.min(maxPossibleScore, Math.max(0, submission.appeal.adjustedTotalScore))
        : Math.max(0, submission.appeal.adjustedTotalScore)
      : curvedTotal;
  const percentage =
    maxPossibleScore > 0
      ? Number(((totalScore / maxPossibleScore) * 100).toFixed(1))
      : 0;
  const passed = percentage >= exam.passingScorePercent;

  return {
    ...submission,
    autoScore,
    manualScore,
    totalScore,
    maxPossibleScore,
    percentage,
    passed,
    status: hasUngradedManual ? 'pending_review' : 'graded',
  };
}
