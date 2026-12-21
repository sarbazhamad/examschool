import * as mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type {
  DifficultyLevel,
  InstitutionLevel,
  QuestionOption,
  QuestionType,
  UserRole,
} from '../types/schema';

export interface ParsedAcademicRow {
  department?: string;
  departmentCode?: string;
  institutionLevel?: InstitutionLevel;
  headName?: string;
  stage?: string;
  stageCode?: string;
  section?: string;
  sectionCode?: string;
  subject?: string;
  subjectCode?: string;
}

export interface ParsedBulkUserRow {
  fullName: string;
  email: string;
  role: UserRole;
  username?: string;
  password?: string;
  studentCode?: string;
  department?: string;
  stage?: string;
  section?: string;
}

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function normalizeInstitutionLevel(raw?: string): InstitutionLevel | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'basic' || v.includes('بنەڕەت') || v.includes('ابتدائ') || v.includes('أساس') || v.includes('primary')) {
    return 'basic';
  }
  if (v === 'high_school' || v.includes('ئامادە') || v.includes('ثانو') || v.includes('high')) {
    return 'high_school';
  }
  if (v === 'institute' || v.includes('پەیمانگا') || v.includes('معهد') || v.includes('instit')) {
    return 'institute';
  }
  if (v === 'university' || v.includes('زانکۆ') || v.includes('جامع') || v.includes('univ')) {
    return 'university';
  }
  return undefined;
}

function splitDelimitedLine(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  if (line.includes(';')) return line.split(';').map((c) => c.trim());
  if (line.includes('|')) return line.split('|').map((c) => c.trim());
  return line.split(',').map((c) => c.trim());
}

export async function extractMatrixFromFile(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();

  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(sheet, {
      header: 1,
      defval: '',
    });
    return rows
      .map((row) => row.map((cell) => String(cell ?? '').trim()))
      .filter((row) => row.some((cell) => cell.length > 0));
  }

  if (name.endsWith('.docx')) {
    const buffer = await file.arrayBuffer();
    const htmlRes = await mammoth.convertToHtml({ arrayBuffer: buffer });
    if (htmlRes.value && htmlRes.value.includes('<table')) {
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlRes.value, 'text/html');
      const tables = Array.from(doc.querySelectorAll('table'));
      const matrix: string[][] = [];
      for (const table of tables) {
        const trs = Array.from(table.querySelectorAll('tr'));
        for (const tr of trs) {
          const cells = Array.from(tr.querySelectorAll('th, td')).map((td) =>
            (td.textContent || '').trim()
          );
          if (cells.some((c) => c.length > 0)) {
            matrix.push(cells);
          }
        }
      }
      if (matrix.length > 0) return matrix;
    }
    const textRes = await mammoth.extractRawText({ arrayBuffer: buffer });
    return (textRes.value || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map(splitDelimitedLine);
  }

  // Fallback for CSV, TXT, TSV, or Word HTML (.doc)
  const text = await file.text();
  if (text.trim().startsWith('<') && text.toLowerCase().includes('<table')) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/html');
    const trs = Array.from(doc.querySelectorAll('tr'));
    const matrix = trs
      .map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((td) => (td.textContent || '').trim())
      )
      .filter((row) => row.some((c) => c.length > 0));
    if (matrix.length > 0) return matrix;
  }

  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map(splitDelimitedLine);
}

function isAcademicHeaderRow(cells: string[]): boolean {
  const joined = cells.map(normalizeHeader).join(' ');
  return (
    joined.includes('department') ||
    joined.includes('stage') ||
    joined.includes('section') ||
    joined.includes('subject') ||
    joined.includes('بەش') ||
    joined.includes('قۆناغ') ||
    joined.includes('پۆل') ||
    joined.includes('هۆبە') ||
    joined.includes('وانە') ||
    joined.includes('القسم') ||
    joined.includes('الشعبة')
  );
}

export function parseAcademicMatrix(matrix: string[][]): ParsedAcademicRow[] {
  if (matrix.length === 0) return [];
  const hasHeader = isAcademicHeaderRow(matrix[0]);
  const headerCells = hasHeader ? matrix[0].map(normalizeHeader) : [];
  const dataRows = hasHeader ? matrix.slice(1) : matrix;

  const findCol = (keywords: string[], fallbackIdx: number): number => {
    if (!hasHeader) return fallbackIdx;
    const exact = headerCells.findIndex((h) => keywords.includes(h));
    if (exact >= 0) return exact;
    const partial = headerCells.findIndex((h) => keywords.some((kw) => h.includes(kw)));
    return partial >= 0 ? partial : -1;
  };

  const colDept = findCol(['department', 'branch', 'بەش', 'لق', 'القسم', 'الفرع'], 0);
  const colDeptCode = findCol(['department code', 'dept code', 'کۆدی بەش', 'رمز القسم'], 1);
  const colLevel = findCol(['level', 'institution level', 'ئاست', 'جۆری خوێندن', 'المرحلة التعليمية'], 2);
  const colStage = findCol(['stage', 'grade', 'class', 'قۆناغ', 'پۆل', 'الصف', 'المرحلة'], 3);
  const colSection = findCol(['section', 'division', 'group', 'هۆبە', 'گرووپ', 'الشعبة'], 4);
  const colSubject = findCol(['subject', 'course', 'وانە', 'بابەت', 'المادة'], 5);
  const colSubjectCode = findCol(['subject code', 'course code', 'کۆدی وانە', 'رمز المادة'], 6);

  return dataRows
    .map((row): ParsedAcademicRow => {
      const get = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');
      return {
        department: get(colDept) || undefined,
        departmentCode: get(colDeptCode) || undefined,
        institutionLevel: normalizeInstitutionLevel(get(colLevel)),
        stage: get(colStage) || undefined,
        section: get(colSection) || undefined,
        subject: get(colSubject) || undefined,
        subjectCode: get(colSubjectCode) || undefined,
      };
    })
    .filter((r) => Boolean(r.department || r.stage || r.section || r.subject));
}

function isUserHeaderRow(cells: string[]): boolean {
  const joined = cells.map(normalizeHeader).join(' ');
  return (
    joined.includes('full name') ||
    joined.includes('fullname') ||
    joined.includes('email') ||
    joined.includes('ناو') ||
    joined.includes('ئیمەیڵ') ||
    joined.includes('الاسم') ||
    joined.includes('البريد')
  );
}

export function parseUsersMatrix(
  matrix: string[][],
  defaultRole: UserRole
): ParsedBulkUserRow[] {
  if (matrix.length === 0) return [];
  const hasHeader = isUserHeaderRow(matrix[0]);
  const headerCells = hasHeader ? matrix[0].map(normalizeHeader) : [];
  const dataRows = hasHeader ? matrix.slice(1) : matrix;

  const findCol = (keywords: string[]): number => {
    if (!hasHeader) return -1;
    const exact = headerCells.findIndex((h) => keywords.includes(h));
    if (exact >= 0) return exact;
    return headerCells.findIndex((h) => keywords.some((kw) => h.includes(kw)));
  };

  const colName = hasHeader ? findCol(['full name', 'fullname', 'name', 'ناوی تەواو', 'ناو', 'الاسم']) : 0;
  const colEmail = hasHeader ? findCol(['email', 'e mail', 'ئیمەیڵ', 'البريد']) : 1;
  const colCode = hasHeader ? findCol(['student code', 'code', 'id', 'کۆدی خوێندکار', 'کۆد', 'الرمز']) : 2;
  const colDept = hasHeader ? findCol(['department', 'branch', 'بەش', 'لق', 'القسم']) : 3;
  const colStage = hasHeader ? findCol(['stage', 'grade', 'class', 'قۆناغ', 'پۆل', 'المرحلة', 'الصف']) : 4;
  const colSection = hasHeader ? findCol(['section', 'group', 'division', 'هۆبە', 'گرووپ', 'الشعبة']) : 5;
  const colRole = hasHeader ? findCol(['role', 'ڕۆڵ', 'الدور']) : -1;
  const colUser = hasHeader ? findCol(['username', 'یوسەر']) : -1;
  const colPass = hasHeader ? findCol(['password', 'پاسۆرد']) : -1;

  return dataRows
    .map((row): ParsedBulkUserRow | null => {
      const get = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');
      const fullName = get(colName >= 0 ? colName : 0);
      const email = get(colEmail >= 0 ? colEmail : 1);
      if (!fullName || !email || !email.includes('@')) return null;

      const rawRole = get(colRole).toLowerCase();
      const role: UserRole =
        rawRole === 'admin' || rawRole === 'teacher' || rawRole === 'student'
          ? rawRole
          : defaultRole;

      return {
        fullName,
        email,
        role,
        studentCode: role === 'student' ? get(colCode) || undefined : undefined,
        department: get(colDept) || undefined,
        stage: get(colStage) || undefined,
        section: get(colSection) || undefined,
        username: get(colUser) || undefined,
        password: get(colPass) || undefined,
      };
    })
    .filter((r): r is ParsedBulkUserRow => r !== null);
}

export function downloadAcademicTemplateExcel(): void {
  const wsData = [
    ['Department', 'Department Code', 'Level', 'Stage', 'Section', 'Subject', 'Subject Code'],
    ['لقی زانستی', 'SCI', 'high_school', 'پۆلی ١٢ زانستی', 'ئ', 'فیزیا', 'PHY-12'],
    ['لقی زانستی', 'SCI', 'high_school', 'پۆلی ١٢ زانستی', 'ب', 'کیمیا', 'CHEM-12'],
    ['تەکنەلۆجیای زانیاری', 'IT', 'institute', 'قۆناغی یەکەم', 'گرووپ A', 'پرۆگرامسازی', 'IT-101'],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, 'AcademicStructure');
  XLSX.writeFile(wb, 'zanst-academic-template.xlsx');
}

export function downloadAcademicTemplateWord(): void {
  const html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40' dir='rtl'>
  <head><meta charset='utf-8'><title>Academic Structure Template</title>
  <style>table{border-collapse:collapse;width:100%;font-family:Arial,sans-serif}th,td{border:1px solid #94a3b8;padding:8px;text-align:start}th{background:#eff6ff;color:#1e3a8a}</style>
  </head><body>
  <h2>نموونەی هاوردەکردنی بەش و قۆناغ و هۆبە و وانە (Word)</h2>
  <table>
    <thead><tr><th>Department</th><th>Department Code</th><th>Level</th><th>Stage</th><th>Section</th><th>Subject</th><th>Subject Code</th></tr></thead>
    <tbody>
      <tr><td>لقی زانستی</td><td>SCI</td><td>high_school</td><td>پۆلی ١٢ زانستی</td><td>ئ</td><td>فیزیا</td><td>PHY-12</td></tr>
      <tr><td>لقی زانستی</td><td>SCI</td><td>high_school</td><td>پۆلی ١٢ زانستی</td><td>ب</td><td>کیمیا</td><td>CHEM-12</td></tr>
    </tbody>
  </table></body></html>`;
  const blob = new Blob([html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'zanst-academic-template.doc';
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadUsersTemplateExcel(role: UserRole): void {
  const wsData =
    role === 'student'
      ? [
          ['Full Name', 'Email', 'Student Code', 'Department', 'Stage', 'Section'],
          ['سارا کەمەر', 'sara.student@zanst.edu.krd', 'STD-201', 'لقی زانستی', 'پۆلی ١٢ زانستی', 'ئ'],
          ['هێمن ئاراس', 'hemin.student@zanst.edu.krd', 'STD-202', 'لقی زانستی', 'پۆلی ١٢ زانستی', 'ب'],
        ]
      : [
          ['Full Name', 'Email', 'Code', 'Department', 'Stage', 'Section'],
          ['د. ڕێبین محەمەد', 'rebin.teacher@zanst.edu.krd', '', 'لقی زانستی', 'پۆلی ١٢ زانستی', 'ئ'],
        ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, 'Users');
  XLSX.writeFile(wb, `zanst-${role}s-template.xlsx`);
}

export function downloadUsersTemplateWord(role: UserRole): void {
  const rowsHtml =
    role === 'student'
      ? `<tr><td>سارا کەمەر</td><td>sara.student@zanst.edu.krd</td><td>STD-201</td><td>لقی زانستی</td><td>پۆلی ١٢ زانستی</td><td>ئ</td></tr>
         <tr><td>هێمن ئاراس</td><td>hemin.student@zanst.edu.krd</td><td>STD-202</td><td>لقی زانستی</td><td>پۆلی ١٢ زانستی</td><td>ب</td></tr>`
      : `<tr><td>د. ڕێبین محەمەد</td><td>rebin.teacher@zanst.edu.krd</td><td></td><td>لقی زانستی</td><td>پۆلی ١٢ زانستی</td><td>ئ</td></tr>`;
  const html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40' dir='rtl'>
  <head><meta charset='utf-8'><title>Users Template</title>
  <style>table{border-collapse:collapse;width:100%;font-family:Arial,sans-serif}th,td{border:1px solid #94a3b8;padding:8px;text-align:start}th{background:#f0fdf4;color:#14532d}</style>
  </head><body>
  <h2>نموونەی هاوردەکردنی بەکارهێنەران (Word)</h2>
  <table>
    <thead><tr><th>Full Name</th><th>Email</th><th>Student Code</th><th>Department</th><th>Stage</th><th>Section</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table></body></html>`;
  const blob = new Blob([html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zanst-${role}s-template.doc`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface ParsedBulkQuestionRow {
  type: QuestionType;
  difficulty: DifficultyLevel;
  points: number;
  stem: string;
  options?: QuestionOption[];
  correctOptionIds?: string[];
  correctBoolean?: boolean;
  acceptedAnswers?: string[];
  explanation?: string;
  tags?: string[];
}

function normalizeQuestionType(raw: string): QuestionType {
  const v = raw.trim().toLowerCase();
  if (v === 'mcq_multi' || v.includes('multi') || v.includes('فرە')) return 'mcq_multi';
  if (v === 'true_false' || v === 'tf' || v.includes('true') || v.includes('ڕاست')) return 'true_false';
  if (v === 'fill_blank' || v.includes('blank') || v.includes('بۆشایی')) return 'fill_blank';
  if (v === 'short_answer' || v.includes('short') || v.includes('کورت')) return 'short_answer';
  if (v === 'long_essay' || v === 'essay' || v.includes('essay') || v.includes('داڕشتن')) return 'long_essay';
  return 'mcq_single';
}

function normalizeDifficulty(raw: string): DifficultyLevel {
  const v = raw.trim().toLowerCase();
  if (v === 'easy' || v.includes('ئاسان') || v.includes('سهل')) return 'easy';
  if (v === 'hard' || v.includes('قورس') || v.includes('صعب')) return 'hard';
  return 'medium';
}

function isQuestionHeaderRow(cells: string[]): boolean {
  const joined = cells.map(normalizeHeader).join(' ');
  return (
    joined.includes('stem') ||
    joined.includes('question') ||
    joined.includes('پرسیار') ||
    joined.includes('السؤال') ||
    joined.includes('option') ||
    joined.includes('correct')
  );
}

export function parseQuestionsMatrix(matrix: string[][]): ParsedBulkQuestionRow[] {
  if (matrix.length === 0) return [];
  const hasHeader = isQuestionHeaderRow(matrix[0]);
  const headerCells = hasHeader ? matrix[0].map(normalizeHeader) : [];
  const dataRows = hasHeader ? matrix.slice(1) : matrix;

  const findCol = (keywords: string[], fallbackIdx: number): number => {
    if (!hasHeader) return fallbackIdx;
    const exact = headerCells.findIndex((h) => keywords.includes(h));
    if (exact >= 0) return exact;
    const partial = headerCells.findIndex((h) => keywords.some((kw) => h.includes(kw)));
    return partial >= 0 ? partial : -1;
  };

  const colType = findCol(['type', 'question type', 'جۆر', 'النوع'], 0);
  const colDiff = findCol(['difficulty', 'level', 'ئاست', 'قورسی', 'الصعوبة'], 1);
  const colPts = findCol(['points', 'score', 'marks', 'خاڵ', 'نمرە', 'الدرجة'], 2);
  const colStem = findCol(['stem', 'question', 'دەقی پرسیار', 'پرسیار', 'السؤال'], 3);
  const colOptA = findCol(['option a', 'optiona', 'a', 'هەڵبژاردنی ئ', 'ئ'], 4);
  const colOptB = findCol(['option b', 'optionb', 'b', 'هەڵبژاردنی ب', 'ب'], 5);
  const colOptC = findCol(['option c', 'optionc', 'c', 'هەڵبژاردنی ج', 'ج'], 6);
  const colOptD = findCol(['option d', 'optiond', 'd', 'هەڵبژاردنی د', 'د'], 7);
  const colCorrect = findCol(['correct', 'answer', 'وەڵامی ڕاست', 'وەڵام', 'الإجابة'], 8);
  const colExpl = findCol(['explanation', 'ڕوونکردنەوە', 'التوضيح'], 9);
  const colTags = findCol(['tags', 'topic', 'تاگ', 'بابەت', 'الوسوم'], 10);

  return dataRows
    .map((row): ParsedBulkQuestionRow | null => {
      const get = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');
      const stem = get(colStem);
      if (!stem) return null;

      const type = normalizeQuestionType(get(colType));
      const difficulty = normalizeDifficulty(get(colDiff));
      const parsedPts = Number(get(colPts));
      const points = Number.isFinite(parsedPts) && parsedPts > 0 ? parsedPts : 2;
      const correctRaw = get(colCorrect);
      const explanation = get(colExpl) || undefined;
      const rawTags = get(colTags);
      const tags = rawTags
        ? rawTags
            .split(/[,;،]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

      if (type === 'mcq_single' || type === 'mcq_multi') {
        const rawOpts = [get(colOptA), get(colOptB), get(colOptC), get(colOptD)];
        const options: QuestionOption[] = rawOpts
          .map((txt, idx) => ({ id: `opt-${idx + 1}`, text: txt }))
          .filter((o) => o.text.length > 0);
        const letterMap: Record<string, string> = {
          a: 'opt-1',
          '1': 'opt-1',
          ئ: 'opt-1',
          أ: 'opt-1',
          b: 'opt-2',
          '2': 'opt-2',
          ب: 'opt-2',
          c: 'opt-3',
          '3': 'opt-3',
          ج: 'opt-3',
          d: 'opt-4',
          '4': 'opt-4',
          د: 'opt-4',
        };
        const tokens = correctRaw
          .split(/[,;،\s]+/)
          .map((tok) => tok.trim().toLowerCase())
          .filter(Boolean);
        const correctOptionIds = tokens
          .map((tok) => letterMap[tok] || options.find((o) => o.text.toLowerCase() === tok)?.id)
          .filter((id): id is string => Boolean(id));
        return {
          type,
          difficulty,
          points,
          stem,
          options: options.length >= 2 ? options : [
            { id: 'opt-1', text: rawOpts[0] || 'A' },
            { id: 'opt-2', text: rawOpts[1] || 'B' },
          ],
          correctOptionIds: correctOptionIds.length > 0 ? correctOptionIds : ['opt-1'],
          explanation,
          tags,
        };
      }

      if (type === 'true_false') {
        const c = correctRaw.trim().toLowerCase();
        const isTrue =
          c === 'true' || c === '1' || c === 't' || c.includes('ڕاست') || c.includes('صح');
        return {
          type,
          difficulty,
          points,
          stem,
          correctBoolean: isTrue,
          explanation,
          tags,
        };
      }

      if (type === 'fill_blank') {
        const acceptedAnswers = correctRaw
          .split(/[,;|،]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          type,
          difficulty,
          points,
          stem,
          acceptedAnswers: acceptedAnswers.length > 0 ? acceptedAnswers : ['—'],
          explanation,
          tags,
        };
      }

      return {
        type,
        difficulty,
        points,
        stem,
        explanation,
        tags,
      };
    })
    .filter((r): r is ParsedBulkQuestionRow => r !== null);
}

export function downloadQuestionsTemplateExcel(): void {
  const wsData = [
    ['Type', 'Difficulty', 'Points', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct', 'Explanation', 'Tags'],
    ['mcq_single', 'easy', 2, 'What is the SI unit of force?', 'Newton', 'Joule', 'Watt', 'Pascal', 'A', 'Force is measured in Newtons (N).', 'physics,mechanics'],
    ['true_false', 'easy', 2, 'Water boils at 100°C at standard atmospheric pressure.', '', '', '', '', 'true', 'At 1 atm, boiling point is 100°C.', 'chemistry,heat'],
    ['short_answer', 'medium', 5, 'Explain Newton second law briefly.', '', '', '', '', '', 'F = m * a', 'physics,laws'],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, 'Questions');
  XLSX.writeFile(wb, 'zanst-questions-template.xlsx');
}

export function downloadQuestionsTemplateWord(): void {
  const html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
  <head><meta charset='utf-8'><title>Questions Template</title>
  <style>table{border-collapse:collapse;width:100%;font-family:Arial,sans-serif;font-size:12px}th,td{border:1px solid #94a3b8;padding:6px;text-align:left}th{background:#eff6ff;color:#1e3a8a}</style>
  </head><body>
  <h2>ZanstExam Question Bank Bulk Import Template (Word)</h2>
  <table>
    <thead><tr><th>Type</th><th>Difficulty</th><th>Points</th><th>Question</th><th>Option A</th><th>Option B</th><th>Option C</th><th>Option D</th><th>Correct</th><th>Explanation</th><th>Tags</th></tr></thead>
    <tbody>
      <tr><td>mcq_single</td><td>easy</td><td>2</td><td>What is 2 + 2?</td><td>3</td><td>4</td><td>5</td><td>6</td><td>B</td><td>Basic addition</td><td>math,arithmetic</td></tr>
      <tr><td>true_false</td><td>medium</td><td>2</td><td>The Earth revolves around the Sun.</td><td></td><td></td><td></td><td></td><td>true</td><td>Heliocentric orbit</td><td>science</td></tr>
    </tbody>
  </table></body></html>`;
  const blob = new Blob([html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'zanst-questions-template.doc';
  a.click();
  URL.revokeObjectURL(url);
}
