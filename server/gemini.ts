import { GoogleGenAI, Type } from '@google/genai';
import type { ExamDifficulty, ExamQuestion } from '../src/types/domain.ts';

const MODEL_NAME = 'gemini-4-hydrogen';
const BACKUP_MODEL_NAME = 'gemini-3.5-flash-lite';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithBackoff(
  ai: GoogleGenAI,
  params: {
    contents: string;
    config?: Record<string, unknown>;
  },
) {
  const models = [MODEL_NAME, BACKUP_MODEL_NAME];
  let lastErr: unknown;

  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await ai.models.generateContent({
          model,
          contents: params.contents,
          config: params.config,
        });
      } catch (err) {
        lastErr = err;
        const msg = (err instanceof Error ? err.message : String(err)).toUpperCase();
        const isNotFound = msg.includes('404') || msg.includes('NOT_FOUND');
        const isTransient =
          msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('HIGH DEMAND') ||
          msg.includes('OVERLOADED') ||
          msg.includes('DEADLINE_EXCEEDED');

        if (isNotFound) break;
        if (isTransient) {
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
            continue;
          }
          break;
        }
        throw err;
      }
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('Gemini is experiencing high demand. Please try again in a few seconds.');
}

function stripHtmlCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:html)?\s*([\s\S]*?)```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export async function generateInteractiveLabHtml(params: {
  subjectTitle: string;
  chapterTitle: string;
  studyNotes: string;
  conceptPrompt: string;
  existingHtml?: string;
  refinementPrompt?: string;
}): Promise<string> {
  const ai = getAiClient();

  const isRefine = Boolean(params.existingHtml && params.refinementPrompt);
  const systemInstruction = `You build self-contained, single-file interactive HTML5/CSS/JS educational simulations for teenagers (ages 10-18).
Visual design rules:
- Obsidian dark background (#090D16), subtle dark slate surface cards (#101726) with hairline borders (rgba(148,163,184,0.18)), electric cyan (#00F5D4), neon violet (#9D4EDD), and warm amber (#FFBE0B) accents.
- Crisp geometric sans-serif typography (system-ui) and monospace numeric readouts.
- Must work completely offline inside a sandboxed iframe (sandbox="allow-scripts") with ZERO external CDN links, external fonts, or external scripts.
- Include real interactive controls (sliders with live numeric values and units, toggle buttons, reset/play controls) and dynamic visual feedback on an HTML5 <canvas> or inline SVG.
- Keep height compact and responsive (fits cleanly inside ~420px-480px iframe without overflowing).
- Return ONLY raw valid HTML starting with <!doctype html>. Do not wrap in markdown explanations.`;

  const prompt = isRefine
    ? `Refine the following interactive HTML5 simulation for "${params.subjectTitle} — ${params.chapterTitle}".
Refinement request: ${params.refinementPrompt}

Existing HTML:
${params.existingHtml}`
    : `Create a single-file interactive HTML5/CSS/JS learning simulation for:
Subject: ${params.subjectTitle}
Chapter: ${params.chapterTitle}
Concept focus: ${params.conceptPrompt || 'Core interactive concept from the chapter notes'}

Chapter Notes:
${params.studyNotes.slice(0, 3000)}`;

  const response = await generateWithBackoff(ai, {
    contents: prompt,
    config: {
      systemInstruction,
    },
  });

  const html = stripHtmlCodeFence(response.text ?? '');
  if (!html || !html.toLowerCase().includes('<html')) {
    throw new Error('Gemini did not return valid HTML for the simulation.');
  }
  return html;
}

export async function generateChapterExamQuestions(params: {
  subjectTitle: string;
  chapterTitle: string;
  studyNotes: string;
  difficulty: ExamDifficulty;
}): Promise<ExamQuestion[]> {
  const ai = getAiClient();

  const response = await generateWithBackoff(ai, {
    contents: `Generate an engaging 4-question interactive chapter exam for a student aged 10-18.
Subject: ${params.subjectTitle}
Chapter: ${params.chapterTitle}
Difficulty: ${params.difficulty}
Chapter Notes:
${params.studyNotes.slice(0, 3500)}

Requirements:
- Include exactly 4 questions mixing all three types:
  - Question 1: type "mcq" (4 clear options, max_marks: 2)
  - Question 2: type "fill_blank" (concise single word/number/formula blank, max_marks: 2)
  - Question 3: type "mcq" (4 clear options, max_marks: 3)
  - Question 4: type "short_answer" (open-ended conceptual explanation, max_marks: 3)
- Total marks must sum to 10.
- Calibrate depth to "${params.difficulty}" (Starter = foundational recall, Standard = application, Boss Level = tricky synthesis/edge case).`,
    config: {
      systemInstruction:
        'You are an encouraging, sharp private tutor designing interactive STEM and humanities chapter exams for Gen-Z students.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            type: { type: Type.STRING, description: 'One of mcq, fill_blank, short_answer' },
            prompt: { type: Type.STRING },
            options: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Required 4 options for mcq, empty array otherwise',
            },
            correct_answer: { type: Type.STRING },
            max_marks: { type: Type.INTEGER },
            topic_tag: { type: Type.STRING },
          },
          required: ['id', 'type', 'prompt', 'correct_answer', 'max_marks', 'topic_tag'],
        },
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '[]').trim()) as ExamQuestion[];
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Failed to generate exam questions.');
  }
  return parsed.map((q, idx) => ({
    ...q,
    id: q.id || `q${idx + 1}`,
    type:
      q.type === 'mcq' || q.type === 'fill_blank' || q.type === 'short_answer'
        ? q.type
        : 'short_answer',
    options: q.type === 'mcq' ? q.options ?? [] : undefined,
    max_marks: Math.max(1, Number(q.max_marks) || 2),
  }));
}

export async function gradeStudentExamAnswer(params: {
  question: ExamQuestion;
  studentAnswer: string;
  chapterTitle: string;
  difficulty: ExamDifficulty;
  isRetryAfterHint: boolean;
}): Promise<{
  is_correct: boolean;
  marks_awarded: number;
  feedback: string;
  needs_hint_followup: boolean;
  hint?: string;
}> {
  const ai = getAiClient();

  const response = await generateWithBackoff(ai, {
    contents: `Grade this student's answer in real time.
Chapter: ${params.chapterTitle} (${params.difficulty})
Question Type: ${params.question.type}
Question: ${params.question.prompt}
Reference Correct Answer: ${params.question.correct_answer}
Max Marks: ${params.question.max_marks}
Student Answer: ${params.studentAnswer}
Already Received Hint Previously: ${params.isRetryAfterHint ? 'YES' : 'NO'}

Rules:
- Give concise, encouraging, Gen-Z-friendly tutor feedback (natural, modern, zero cringe slang).
- For "short_answer" questions: if the student is partially right, vague, or stuck AND Already Received Hint Previously is NO, set needs_hint_followup = true and provide a smart 1-sentence coaching hint without giving away the answer!
- If Already Received Hint Previously is YES, or for mcq/fill_blank, always set needs_hint_followup = false and award final marks_awarded from 0 to ${params.question.max_marks}.`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          is_correct: { type: Type.BOOLEAN },
          marks_awarded: { type: Type.INTEGER },
          feedback: { type: Type.STRING },
          needs_hint_followup: { type: Type.BOOLEAN },
          hint: { type: Type.STRING },
        },
        required: ['is_correct', 'marks_awarded', 'feedback', 'needs_hint_followup'],
      },
    },
  });

  const graded = JSON.parse((response.text ?? '{}').trim()) as {
    is_correct: boolean;
    marks_awarded: number;
    feedback: string;
    needs_hint_followup: boolean;
    hint?: string;
  };

  const allowFollowup =
    params.question.type === 'short_answer' &&
    !params.isRetryAfterHint &&
    Boolean(graded.needs_hint_followup);

  return {
    is_correct: Boolean(graded.is_correct),
    marks_awarded: Math.max(0, Math.min(params.question.max_marks, Number(graded.marks_awarded) || 0)),
    feedback: graded.feedback || 'Answer recorded.',
    needs_hint_followup: allowFollowup,
    hint: allowFollowup ? graded.hint || 'Think about the core relationship in this chapter and try once more.' : undefined,
  };
}
