import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import type { Tool } from '@anthropic-ai/sdk/resources/messages';
import { parseAnthropicJSON } from '@/app/lib/json-response';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const QUESTIONS_TOOL_INPUT_SCHEMA: Tool.InputSchema = {
  type: 'object',
  properties: {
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
  required: ['questions'],
  additionalProperties: false,
};

export async function POST(request: NextRequest) {
  try {
    const { cvContent, jobDescription, additionalInfo } = await request.json();

    const userPrompt = `You are a CV writing assistant preparing to write a tailored CV. Review the user's documents and job description, then generate the minimum clarifying questions needed.

CV / Uploaded Documents:
${cvContent || '(none provided)'}

Additional Information from User:
${additionalInfo || '(none provided)'}

Job Description:
${jobDescription}

Based on this content, generate ONLY questions you genuinely need answered — skip anything already clear from the documents.

Key areas to ask about (only if not clear):
1. Experience level: Fresher / 1–3 years / 4–7 years / 8+ years
2. Specific target role or job title
3. Target geography: domestic or international audience?
4. Any specific emphasis, sections, or constraints to apply

Rules:
- Generate 2–5 questions maximum
- If the CV and JD already make everything clear, return an empty array: []
- Use options (multiple choice) when there are standard choices; use null for open-ended
- Do NOT ask about things already stated in the documents

Use the return_questions tool to return an object with a "questions" array:
{
  "questions": [
    { "question": "What is your experience level?", "options": ["Fresher (0–1 yrs)", "Early career (1–3 yrs)", "Mid-level (4–7 yrs)", "Senior (8+ yrs)"] },
    { "question": "Which specific role are you targeting?", "options": null }
  ]
}`;

    const message = await client.messages.create({
      model: 'claude-sonnet-5-5',
      max_tokens: 1024,
      thinking: { type: 'between_tools' },
      messages: [{ role: 'user', content: userPrompt }],
      tools: [
        {
          name: 'return_questions',
          description: 'Return the minimum clarifying questions needed.',
          input_schema: QUESTIONS_TOOL_INPUT_SCHEMA,
        },
      ],
    });

    const toolBlock = message.content.find(
      (block) => block.type === 'tool_use' && block.name === 'return_questions'
    );
    const rawText = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    const parsed = toolBlock?.type === 'tool_use'
      ? toolBlock.input
      : parseAnthropicJSON(rawText, 'questions');
    const questions = (parsed as { questions?: unknown[] }).questions;

    return NextResponse.json({
      success: true,
      questions: Array.isArray(questions) ? questions : [],
    });
  } catch (error) {
    console.error('Error generating questions:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
