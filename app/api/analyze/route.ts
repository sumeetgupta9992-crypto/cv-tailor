import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import type { Tool } from '@anthropic-ai/sdk/resources/messages';
import { parseAnthropicJSON } from '@/app/lib/json-response';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const ANALYZE_SYSTEM = `You are a CV analysis assistant. Use the return_analysis tool to return the analysis. Do not return raw JSON text.`;

const ANALYSIS_TOOL_INPUT_SCHEMA: Tool.InputSchema = {
  type: 'object',
  properties: {
    jd_requirements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          requirement: { type: 'string' },
          match_status: {
            type: 'string',
            enum: ['strong_match', 'partial_match', 'not_found'],
          },
        },
        required: ['requirement', 'match_status'],
        additionalProperties: false,
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: {
            anyOf: [
              { type: 'array', items: { type: 'string' } },
              { type: 'null' },
            ],
          },
        },
        required: ['question', 'options'],
        additionalProperties: false,
      },
    },
  },
  required: ['jd_requirements', 'questions'],
  additionalProperties: false,
};

export async function POST(request: NextRequest) {
  try {
    const { cvContent, jobDescription } = await request.json();

    const hasJD = Boolean(jobDescription?.trim());

    const userPrompt = `${hasJD ? 'Analyze this candidate profile against the job description.' : 'Analyze this candidate profile.'}

Profile:
${cvContent || '(not provided)'}

${hasJD ? `Job Description:\n${jobDescription}` : ''}

Use the return_analysis tool to return:
{
  "jd_requirements": [],
  "questions": []
}

${hasJD
  ? 'jd_requirements: array of 4-5 objects { "requirement": string, "match_status": "strong_match"|"partial_match"|"not_found" }. Cover hard requirements: visa/work authorization, minimum years of experience, mandatory skills.'
  : 'jd_requirements: empty array.'}
questions: array of 2-5 objects { "question": string, "options": string[]|null }. Ask about gaps that would strengthen the CV${hasJD ? ' or that the JD values' : ''}. ALWAYS prefer multiple-choice: give 3-5 specific, concrete options whenever possible. Do NOT include "Other" in the options array — the UI adds it automatically. Only use null (open-ended) when the question genuinely cannot have predefined options (e.g. "What is your GitHub username?"). Return fewer questions if the profile is already comprehensive.

FRESHER DETECTION: If the profile suggests a college student or fresher (current student, recent grad, no full-time work experience, internships only), frame ALL questions positively and assume they have done SOMETHING in every area. Never ask "Do you have X?" — instead ask "Which of these best describes your X?" or "What type of X have you done?". Never frame questions in a way that leads to a dead-end "No" answer. Assume they have academic projects, coursework, club activities, or online learning to draw from.`;

    const message = await client.messages.create({
      model: 'claude-sonnet-5-5',
      max_tokens: 1024,
      thinking: { type: 'between_tools' },
      system: ANALYZE_SYSTEM,
      messages: [{ role: 'user', content: userPrompt }],
      tools: [
        {
          name: 'return_analysis',
          description: 'Return the CV analysis requirements and clarifying questions.',
          input_schema: ANALYSIS_TOOL_INPUT_SCHEMA,
        },
      ],
    });

    const toolBlock = message.content.find(
      (block) => block.type === 'tool_use' && block.name === 'return_analysis'
    );
    const rawText = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    const parsed = toolBlock?.type === 'tool_use'
      ? toolBlock.input
      : parseAnthropicJSON(rawText, 'analyze');
    const analysis = parsed as {
      jd_requirements?: unknown[];
      questions?: unknown[];
    };

    return NextResponse.json({
      success: true,
      jd_requirements: Array.isArray(analysis.jd_requirements) ? analysis.jd_requirements : [],
      questions: Array.isArray(analysis.questions) ? analysis.questions : [],
    });
  } catch (error) {
    console.error('Analyze error:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
