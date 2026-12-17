function removeComments(text: string): string {
  let result = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (inString) {
      result += char;
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      result += char;
    } else if (char === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i += 1;
      result += '\n';
    } else if (char === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') result += '\n';
        i += 1;
      }
      i += 1;
    } else {
      result += char;
    }
  }

  return result;
}

export function parseAnthropicJSON(text: string, routeName: string): unknown {
  console.log(`[${routeName}] Raw response:`, text.substring(0, 1000));

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const cleaned = removeComments(fenced ? fenced[1] : text)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/,\s*([}\]])/g, '$1')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const objectMatch = cleaned.match(/\{[\s\S]*\}/);
    const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
    const extracted = objectMatch?.[0] ?? arrayMatch?.[0];
    if (extracted) return JSON.parse(extracted);
    throw new Error('Response did not contain valid JSON');
  }
}
